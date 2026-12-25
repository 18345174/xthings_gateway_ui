#!/usr/bin/env python3
"""Every 30 seconds, analyze one frame from each online ONVIF camera."""

import base64
import hashlib
import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
import uuid

DEVICES = "http://127.0.0.1:4180/api/station/devices"
API = "http://127.0.0.1:8080/v1/chat/completions"
HEALTH = "http://127.0.0.1:8080/health"
ACTIVITY = "http://127.0.0.1:4180/api/station/activity/vlm"
INTERVAL = 30
NEXT_CAMERA_AT = {}
RESTART_COOLDOWN = 90
ALIVE_5XX_BEFORE_RESTART = 4
FAILED_RESTART_BACKOFF = 600
INBOX = Path("/opt/xthings-station/data/vlm/inbox")
ROOT = Path("/var/lib/xthings-ai/camera-watch")
LOG = ROOT / "analysis.log"
DIAGNOSTIC_LOG = ROOT / "diagnostics.jsonl"
LAST_RESTART = 0.0
ALIVE_5XX_STREAK = 0
SEEN_RECOVERY_COUNT = None
NEXT_RESTART_AT = 0.0
PCI_SYSFS = {
    "npu_link_speed": Path("/sys/bus/pci/devices/0002:21:00.0/current_link_speed"),
    "npu_link_width": Path("/sys/bus/pci/devices/0002:21:00.0/current_link_width"),
    "npu_max_link_speed": Path("/sys/bus/pci/devices/0002:21:00.0/max_link_speed"),
    "npu_max_link_width": Path("/sys/bus/pci/devices/0002:21:00.0/max_link_width"),
    "root_link_speed": Path("/sys/bus/pci/devices/0002:20:00.0/current_link_speed"),
    "root_link_width": Path("/sys/bus/pci/devices/0002:20:00.0/current_link_width"),
    "link_health_enable": Path("/sys/bus/pci/drivers/dx_dma_pcie/link_health_enable"),
    "npu_aer_correctable": Path("/sys/bus/pci/devices/0002:21:00.0/aer_dev_correctable"),
    "npu_aer_nonfatal": Path("/sys/bus/pci/devices/0002:21:00.0/aer_dev_nonfatal"),
    "npu_aer_fatal": Path("/sys/bus/pci/devices/0002:21:00.0/aer_dev_fatal"),
    "npu_link_state": Path("/sys/devices/virtual/dxrt/dxrt0/recovery/link_state"),
    "npu_recovery_reason": Path("/sys/devices/virtual/dxrt/dxrt0/recovery/last_recovery_reason"),
    "npu_recovery_count": Path("/sys/devices/virtual/dxrt/dxrt0/recovery/recovery_count"),
}
PROMPT = (
    "You are a security vision analysis assistant. Output only JSON with no extra text, "
    "explanations or comments. Required JSON fields:\n"
    "people_count: Confirmed number of people in the frame, numeric type\n"
    "scene: Describe the visible scene in one or two sentences. Always required, including when nobody is present. "
    "Never use None, null, or an empty string.\n"
    "human_behavior: If people_count is 0, use an empty string. "
    "If people_count is greater than 0, describe what the people are doing.\n"
    'risk_level: Risk level, must be one of "High", "Medium", "Low"'
)


class ModelUnavailable(RuntimeError):
    pass


def stamp():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _safe_error(error):
    text = " ".join(str(error or "").split())
    text = re.sub(r"(?i)\b(?:rtsp|https?|ftp)://\S+", "[redacted-url]", text)
    text = re.sub(
        r"(?i)\b(password|passwd|token|secret|authorization)=\S+",
        r"\1=[redacted]",
        text,
    )
    return text[:300]


def _read_sysfs(path):
    try:
        return path.read_text(encoding="utf-8").strip()
    except (OSError, UnicodeError):
        return None


def pcie_snapshot():
    snapshot = {}
    for name, path in PCI_SYSFS.items():
        value = _read_sysfs(path)
        if value is not None:
            snapshot[name] = value
    return snapshot


def kernel_tail(limit=8):
    try:
        result = subprocess.run(
            ["dmesg", "-T"],
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    lines = [
        _safe_error(line)
        for line in result.stdout.splitlines()
        if any(token in line for token in ("dx_dma", "dxrt", "dxllm"))
    ]
    return lines[-limit:]


def link_is_ready():
    state = _read_sysfs(PCI_SYSFS["npu_link_state"])
    return state in (None, "ready")


LINK_SETTLE_S = 15


def model_service_state():
    try:
        result = subprocess.run(
            ["systemctl", "is-active", "dxllm-qwen.service"],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    return (result.stdout or "").strip() or "unknown"



def npu_recovery_count():
    raw = _read_sysfs(PCI_SYSFS["npu_recovery_count"])
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def reload_after_npu_reset():
    """The NPU firmware can reboot while dxllm stays up. Reload the server once the link has settled."""
    global SEEN_RECOVERY_COUNT
    count = npu_recovery_count()
    if count is None:
        return
    if SEEN_RECOVERY_COUNT is None:
        SEEN_RECOVERY_COUNT = count
        return
    if count == SEEN_RECOVERY_COUNT:
        return
    if not link_is_ready():
        diagnostic(
            "npu_reset_waiting_for_link",
            include_pcie=True,
            recovery_count=count,
            previous_count=SEEN_RECOVERY_COUNT,
            kernel=kernel_tail(),
        )
        return
    log("%s NPU recovered (count %s -> %s); reloading the model after the link settled" % (stamp(), SEEN_RECOVERY_COUNT, count))
    diagnostic(
        "npu_reset_reload",
        include_pcie=True,
        recovery_count=count,
        previous_count=SEEN_RECOVERY_COUNT,
        reason=_read_sysfs(PCI_SYSFS["npu_recovery_reason"]),
        kernel=kernel_tail(),
    )
    try:
        restart_model(reason="npu_firmware_reset")
    except Exception as error:
        diagnostic(
            "npu_reset_reload_failed",
            include_pcie=True,
            recovery_count=count,
            error_type=type(error).__name__,
            error=_safe_error(error),
            kernel=kernel_tail(),
        )
        return
    SEEN_RECOVERY_COUNT = npu_recovery_count()
    if SEEN_RECOVERY_COUNT is None:
        SEEN_RECOVERY_COUNT = count

def ensure_model(reason):
    if model_ready():
        return
    state = model_service_state()
    # A live or still-loading server must not be restarted. Restarting during
    # the driver's link-flap recovery quarantines the NPU residency.
    if state in ("active", "activating"):
        diagnostic(
            "model_wait_existing",
            reason=reason,
            service_state=state,
            include_pcie=True,
            kernel=kernel_tail(),
        )
        wait_until_ready()
        return
    restart_model(reason=reason)


def wait_for_link(timeout_s=45):
    started = time.monotonic()
    deadline = started + timeout_s
    stable_since = None
    while time.monotonic() < deadline:
        if link_is_ready():
            if stable_since is None:
                stable_since = time.monotonic()
            elif time.monotonic() - stable_since >= LINK_SETTLE_S:
                return
        else:
            stable_since = None
        time.sleep(1)
    diagnostic(
        "npu_link_not_ready",
        include_pcie=True,
        elapsed_ms=round((time.monotonic() - started) * 1000),
        kernel=kernel_tail(),
    )


def diagnostic(event, include_pcie=False, **fields):
    record = {"ts": stamp(), "event": event}
    for key, value in fields.items():
        if value is not None:
            record[key] = value
    if include_pcie:
        record["pcie"] = pcie_snapshot()
    try:
        ROOT.mkdir(parents=True, exist_ok=True)
        with DIAGNOSTIC_LOG.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record, ensure_ascii=True, separators=(",", ":")) + "\n")
    except OSError as error:
        # Diagnostics must never stop the camera loop.
        print("%s diagnostics_write_error=%s" % (stamp(), _safe_error(error)), flush=True)


def camera_key(camera):
    return hashlib.sha256(camera["entity_id"].encode("utf-8")).hexdigest()[:12]


def log(line):
    ROOT.mkdir(parents=True, exist_ok=True)
    with LOG.open("a", encoding="utf-8") as handle:
        handle.write(line + "\n")
    print(line, flush=True)


def model_ready():
    started = time.monotonic()
    try:
        with urllib.request.urlopen(HEALTH, timeout=5) as response:
            ready = response.status == 200
            if not ready:
                diagnostic(
                    "model_health_bad",
                    status=response.status,
                    elapsed_ms=round((time.monotonic() - started) * 1000),
                )
            return ready
    except (urllib.error.URLError, TimeoutError) as error:
        diagnostic(
            "model_health_error",
            error_type=type(error).__name__,
            error=_safe_error(error),
            elapsed_ms=round((time.monotonic() - started) * 1000),
        )
        return False


def wait_until_ready(timeout_s=75):
    started = time.monotonic()
    diagnostic("model_wait_start", include_pcie=True, timeout_s=timeout_s)
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        if model_ready():
            diagnostic(
                "model_ready",
                include_pcie=True,
                elapsed_ms=round((time.monotonic() - started) * 1000),
            )
            return
        time.sleep(2)
    diagnostic(
        "model_wait_timeout",
        include_pcie=True,
        elapsed_ms=round((time.monotonic() - started) * 1000),
        kernel=kernel_tail(),
    )
    raise RuntimeError("Qwen3.5-2B server was not ready within %ss" % timeout_s)


def restart_model(reason="unspecified"):
    global LAST_RESTART, NEXT_RESTART_AT
    now = time.monotonic()
    if now < NEXT_RESTART_AT:
        diagnostic(
            "model_restart_suppressed",
            reason=reason,
            cooldown_remaining_ms=round((NEXT_RESTART_AT - now) * 1000),
            include_pcie=True,
            kernel=kernel_tail(),
        )
        raise ModelUnavailable("model restart is backing off after a failed NPU reload")
    if LAST_RESTART and now - LAST_RESTART < RESTART_COOLDOWN:
        diagnostic(
            "model_restart_suppressed",
            reason=reason,
            cooldown_remaining_ms=round((RESTART_COOLDOWN - (now - LAST_RESTART)) * 1000),
            include_pcie=True,
        )
        raise ModelUnavailable("model restart is cooling down")
    LAST_RESTART = now
    started = time.monotonic()
    wait_for_link()
    diagnostic("model_restart_begin", reason=reason, include_pcie=True, kernel=kernel_tail())
    log("%s restarting Qwen3.5-2B reason=%s" % (stamp(), reason))
    # A restart during a PCIe link flap frees stale buffer handles and the
    # firmware then quarantines the residency. Stop, wait, then start once.
    stopped = subprocess.run(
        ["systemctl", "stop", "dxllm-qwen.service"], timeout=40, check=False
    )
    time.sleep(8)
    subprocess.run(
        ["systemctl", "reset-failed", "dxllm-qwen.service"], timeout=20, check=False
    )
    started_service = subprocess.run(
        ["systemctl", "start", "dxllm-qwen.service"], timeout=40, check=False
    )
    diagnostic(
        "model_restart_command",
        reason=reason,
        stop_returncode=stopped.returncode,
        start_returncode=started_service.returncode,
        include_pcie=True,
    )
    try:
        wait_until_ready()
    except Exception as error:
        NEXT_RESTART_AT = time.monotonic() + FAILED_RESTART_BACKOFF
        diagnostic(
            "model_restart_failed",
            reason=reason,
            error_type=type(error).__name__,
            error=_safe_error(error),
            elapsed_ms=round((time.monotonic() - started) * 1000),
            backoff_s=FAILED_RESTART_BACKOFF,
            include_pcie=True,
            kernel=kernel_tail(),
        )
        raise
    diagnostic(
        "model_restart_complete",
        reason=reason,
        elapsed_ms=round((time.monotonic() - started) * 1000),
        include_pcie=True,
    )


def online_onvif_cameras():
    with urllib.request.urlopen(DEVICES, timeout=10) as response:
        payload = json.loads(response.read().decode("utf-8"))
    cameras = []
    for device in payload.get("devices") or []:
        if device.get("kind") != "camera":
            continue
        if not device.get("online"):
            continue
        entity_id = device.get("primary_entity_id") or ""
        snapshot = device.get("snapshot_url") or ""
        if not entity_id or not snapshot:
            continue
        cameras.append(
            {
                "name": device.get("name") or entity_id,
                "entity_id": entity_id,
                "snapshot_url": "http://127.0.0.1:4180" + snapshot,
            }
        )
    return cameras


def fetch_jpeg(url):
    with urllib.request.urlopen(url, timeout=15) as response:
        data = response.read()
    if not data.startswith(b"\xff\xd8"):
        raise RuntimeError("snapshot is not a JPEG")
    return data


def _sentence(value):
    return " ".join(str(value or "").split())


def _usable_scene(value):
    scene = _sentence(value)
    lowered = scene.lower()
    if len(scene) < 20:
        return ""
    if any(token in lowered for token in ("people:", "danger:", "danger_detail", "{", "}", "\"scene\"")):
        return ""
    if scene.count("\"") % 2:
        return ""
    return scene


def parse_model(text):
    raw = re.sub(r"<think>.*?</think>", " ", text or "", flags=re.I | re.S)
    match = re.search(r"\{.*\}", raw, re.S)
    if not match:
        log("%s discarded incomplete model reply: %s" % (stamp(), _sentence(raw)[:300]))
        raise ValueError("model omitted the JSON report")
    try:
        data = json.loads(match.group(0))
    except json.JSONDecodeError as error:
        log("%s discarded incomplete model reply: %s" % (stamp(), _sentence(raw)[:300]))
        raise ValueError("model omitted the JSON report") from error
    if not isinstance(data, dict):
        raise ValueError("model omitted the JSON report")
    try:
        people = int(data.get("people_count"))
    except (TypeError, ValueError) as error:
        log("%s discarded incomplete model reply: %s" % (stamp(), _sentence(raw)[:300]))
        raise ValueError("model omitted the JSON report") from error
    def _placeholder(value):
        return _sentence(value).lower() in ("", "none", "null", "n/a", "na", "nil")

    scene = "" if _placeholder(data.get("scene")) else _sentence(data.get("scene"))
    human = "" if _placeholder(data.get("human_behavior")) else _sentence(data.get("human_behavior"))
    risk_label = _sentence(data.get("risk_level")).capitalize()
    if people == 0:
        text = scene or human
    else:
        text = human or scene
    if people < 0 or people > 99 or not text or risk_label not in ("High", "Medium", "Low"):
        log("%s discarded incomplete model reply: %s" % (stamp(), _sentence(raw)[:300]))
        raise ValueError("model omitted the JSON report")
    api_level = {"High": "high", "Medium": "low", "Low": "none"}[risk_label]
    return text[:500], people, api_level, risk_label



def analyze_once(jpeg, request_id, camera_name, attempt):
    started = time.monotonic()
    jpeg_sha256 = hashlib.sha256(jpeg).hexdigest()
    diagnostic(
        "inference_start",
        include_pcie=True,
        request_id=request_id,
        camera=camera_name,
        attempt=attempt,
        jpeg_bytes=len(jpeg),
        jpeg_sha256=jpeg_sha256,
    )
    body = {
        "model": "qwen3.5-2b",
        "temperature": 0.1,
        "max_tokens": 512,
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii"),
                            "detail": "auto",
                        },
                    },
                    {"type": "text", "text": PROMPT},
                ],
            }
        ],
    }
    request = urllib.request.Request(
        API,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            payload = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = ""
        try:
            detail = error.read().decode("utf-8", "replace")
        except Exception:
            detail = ""
        diagnostic(
            "inference_http_error",
            include_pcie=True,
            request_id=request_id,
            camera=camera_name,
            attempt=attempt,
            status=error.code,
            error_type=type(error).__name__,
            error=_safe_error(detail or error),
            kernel=kernel_tail(),
            elapsed_ms=round((time.monotonic() - started) * 1000),
        )
        if error.code in (500, 503):
            raise ModelUnavailable("HTTP %s" % error.code) from error
        raise
    except Exception as error:
        diagnostic(
            "inference_error",
            include_pcie=True,
            request_id=request_id,
            camera=camera_name,
            attempt=attempt,
            error_type=type(error).__name__,
            error=_safe_error(error),
            elapsed_ms=round((time.monotonic() - started) * 1000),
        )
        raise

    try:
        result = parse_model(payload["choices"][0]["message"]["content"])
    except Exception as error:
        diagnostic(
            "inference_parse_error",
            include_pcie=True,
            request_id=request_id,
            camera=camera_name,
            attempt=attempt,
            error_type=type(error).__name__,
            error=_safe_error(error),
            elapsed_ms=round((time.monotonic() - started) * 1000),
        )
        raise

    scene, people, risk_level, detail = result
    usage = payload.get("usage") if isinstance(payload, dict) else None
    usage_fields = {}
    if isinstance(usage, dict):
        for name in ("prompt_tokens", "completion_tokens", "total_tokens"):
            value = usage.get(name)
            if isinstance(value, (int, float)):
                usage_fields[name] = value
    diagnostic(
        "inference_complete",
        include_pcie=True,
        request_id=request_id,
        camera=camera_name,
        attempt=attempt,
        elapsed_ms=round((time.monotonic() - started) * 1000),
        people=people,
        danger=risk_level == "high",
        risk=risk_level,
        scene_chars=len(scene),
        **usage_fields,
    )
    return result


def note_analysis_ok():
    global ALIVE_5XX_STREAK
    ALIVE_5XX_STREAK = 0


def analyze(jpeg, request_id, camera_name):
    global ALIVE_5XX_STREAK
    try:
        result = analyze_once(jpeg, request_id, camera_name, 1)
        note_analysis_ok()
        return result
    except ValueError:
        if not model_ready():
            diagnostic("inference_retry", request_id=request_id, camera=camera_name, reason="invalid_reply_model_unready")
            restart_model(reason="invalid_reply_model_unready")
            result = analyze_once(jpeg, request_id, camera_name, 2)
            note_analysis_ok()
            return result
        try:
            result = analyze_once(jpeg, request_id, camera_name, 2)
            note_analysis_ok()
            return result
        except ModelUnavailable:
            diagnostic("inference_retry", request_id=request_id, camera=camera_name, reason="invalid_reply_followup_5xx")
            restart_model(reason="invalid_reply_followup_5xx")
            result = analyze_once(jpeg, request_id, camera_name, 3)
            note_analysis_ok()
            return result
    except ModelUnavailable:
        if model_ready():
            ALIVE_5XX_STREAK += 1
            wedged = ALIVE_5XX_STREAK >= ALIVE_5XX_BEFORE_RESTART and link_is_ready()
            diagnostic(
                "inference_retry",
                include_pcie=True,
                request_id=request_id,
                camera=camera_name,
                reason="http_5xx_runtime_wedged" if wedged else "http_5xx_server_alive",
                streak=ALIVE_5XX_STREAK,
                kernel=kernel_tail(),
            )
            if wedged:
                log("%s model is healthy but inference is wedged; restarting after the link settled" % stamp())
                ALIVE_5XX_STREAK = 0
                restart_model(reason="http_5xx_runtime_wedged")
                result = analyze_once(jpeg, request_id, camera_name, 2)
                note_analysis_ok()
                return result
            log("%s model returned 5xx but is still serving; retrying without restart" % stamp())
            time.sleep(3)
            result = analyze_once(jpeg, request_id, camera_name, 2)
            note_analysis_ok()
            return result
        diagnostic(
            "inference_retry",
            include_pcie=True,
            request_id=request_id,
            camera=camera_name,
            reason="http_5xx_server_down",
            kernel=kernel_tail(),
        )
        restart_model(reason="http_5xx_server_down")
        result = analyze_once(jpeg, request_id, camera_name, 2)
        note_analysis_ok()
        return result


def publish(camera, scene, people, risk_level, detail, jpeg, request_id):
    started = time.monotonic()
    INBOX.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9._-]+", "-", camera["entity_id"])[:80]
    name = "%s-%s.jpg" % (datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S"), safe)
    (INBOX / name).write_bytes(jpeg)
    if risk_level not in ("none", "low", "high"):
        risk_level = "none"
    risk_reason = detail or scene
    body = {
        "camera": camera["name"],
        "entity_id": camera["entity_id"],
        "behavior": scene,
        "people": people,
        "risk_level": risk_level,
        "risk_reason": risk_reason,
        "snapshot_file": name,
    }
    request = urllib.request.Request(
        ACTIVITY,
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            payload = json.loads(response.read().decode("utf-8"))
            diagnostic(
                "activity_publish_complete",
                request_id=request_id,
                camera=camera["name"],
                status=response.status,
                stored=bool(payload.get("id")) if isinstance(payload, dict) else False,
                elapsed_ms=round((time.monotonic() - started) * 1000),
            )
            return payload
    except Exception as error:
        diagnostic(
            "activity_publish_error",
            include_pcie=True,
            request_id=request_id,
            camera=camera["name"],
            error_type=type(error).__name__,
            error=_safe_error(error),
            elapsed_ms=round((time.monotonic() - started) * 1000),
        )
        raise


NEXT_TURN = 0
NEXT_AT = 0.0


def claim_due_camera(cameras):
    """Alternate cameras. The next frame starts 30 seconds after the previous one finishes."""
    global NEXT_TURN
    now = time.monotonic()
    if NEXT_AT > now:
        return None, NEXT_AT - now
    NEXT_TURN %= len(cameras)
    return cameras[NEXT_TURN], 0.0


def advance_camera(camera):
    global NEXT_TURN, NEXT_AT
    NEXT_TURN += 1
    NEXT_AT = time.monotonic() + INTERVAL


def cycle():
    reload_after_npu_reset()
    cycle_id = uuid.uuid4().hex[:12]
    started = time.monotonic()
    try:
        cameras = online_onvif_cameras()
    except Exception as error:
        diagnostic(
            "camera_list_error",
            include_pcie=True,
            cycle_id=cycle_id,
            error_type=type(error).__name__,
            error=_safe_error(error),
        )
        log("%s ERROR camera list %s" % (stamp(), _safe_error(error)))
        return 5
    diagnostic("cycle_start", include_pcie=True, cycle_id=cycle_id, cameras=len(cameras))
    if not cameras:
        log("%s ERROR no online camera" % stamp())
        diagnostic("cycle_empty", cycle_id=cycle_id)
        return INTERVAL
    camera, wait = claim_due_camera(cameras)
    if camera is None:
        return wait
    for index, camera in enumerate([camera], start=1):
        request_id = "%s-%d" % (cycle_id, index)
        camera_name = camera["name"]
        request_started = time.monotonic()
        diagnostic(
            "camera_request_start",
            include_pcie=True,
            cycle_id=cycle_id,
            request_id=request_id,
            camera=camera_name,
            camera_key=camera_key(camera),
        )
        try:
            if not model_ready():
                diagnostic(
                    "model_not_ready_before_request",
                    include_pcie=True,
                    request_id=request_id,
                    camera=camera_name,
                )
                ensure_model("pre_request_health_failed")
            jpeg = fetch_jpeg(camera["snapshot_url"])
            diagnostic(
                "snapshot_fetched",
                request_id=request_id,
                camera=camera_name,
                jpeg_bytes=len(jpeg),
                jpeg_sha256=hashlib.sha256(jpeg).hexdigest(),
            )
            scene, people, risk_level, detail = analyze(jpeg, request_id, camera_name)
            saved = publish(camera, scene, people, risk_level, detail, jpeg, request_id)
            log("%s %s people=%s risk=%s %s" % (stamp(), camera["name"], people, risk_level, scene))
            diagnostic(
                "camera_request_success",
                include_pcie=True,
                cycle_id=cycle_id,
                request_id=request_id,
                camera=camera_name,
                people=people,
                risk=risk_level,
                stored=bool(saved.get("id")) if isinstance(saved, dict) else False,
                elapsed_ms=round((time.monotonic() - request_started) * 1000),
            )
            if not saved.get("id"):
                log("%s ERROR activity was not stored for %s" % (stamp(), camera["name"]))
        except Exception as exc:
            error = _safe_error(exc)
            diagnostic(
                "camera_request_error",
                include_pcie=True,
                cycle_id=cycle_id,
                request_id=request_id,
                camera=camera_name,
                error_type=type(exc).__name__,
                error=error,
                elapsed_ms=round((time.monotonic() - request_started) * 1000),
            )
            log("%s ERROR %s %s" % (stamp(), camera_name, error))
        advance_camera(camera)
    diagnostic(
        "cycle_complete",
        include_pcie=True,
        cycle_id=cycle_id,
        elapsed_ms=round((time.monotonic() - started) * 1000),
    )
    return 0


def main():
    diagnostic(
        "service_start",
        include_pcie=True,
        pid=os.getpid(),
        interval_s=INTERVAL,
        restart_cooldown_s=RESTART_COOLDOWN,
        failed_restart_backoff_s=FAILED_RESTART_BACKOFF,
    )
    try:
        ensure_model("startup_health_failed")
        diagnostic("service_ready", include_pcie=True, pid=os.getpid())
    except Exception as error:
        # Stay alive so the restart backoff survives. Exiting here makes systemd
        # start a new process that immediately reloads the quarantined NPU.
        log("%s ERROR model is not ready at startup: %s" % (stamp(), _safe_error(error)))
        diagnostic(
            "service_start_degraded",
            include_pcie=True,
            pid=os.getpid(),
            error_type=type(error).__name__,
            error=_safe_error(error),
            kernel=kernel_tail(),
        )
    while True:
        wait = cycle()
        if wait and wait > 0:
            time.sleep(wait)


if __name__ == "__main__":
    main()
