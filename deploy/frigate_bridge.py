"""Proxy Station live and recording requests to Frigate on this board."""
from __future__ import annotations

import json
import re
import ssl
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http import HTTPStatus

FRIGATE = "https://127.0.0.1:8971"
CAMERAS = {
    "cam_10_2_0_10": "10.2.0.10",
    "cam_10_2_0_8": "10.2.0.8",
}
_SSL = ssl._create_unverified_context()


def camera_id(raw: str) -> str | None:
    text = urllib.parse.unquote(raw or "")
    for name in CAMERAS:
        if name in text:
            return name
    return None


def _open(path: str, timeout: float = 20):
    request = urllib.request.Request(
        FRIGATE + path,
        headers={"Accept": "multipart/x-mixed-replace, image/jpeg, */*"},
    )
    return urllib.request.urlopen(request, context=_SSL, timeout=timeout)


def _json(path: str):
    with _open(path, timeout=4) as response:
        return json.loads(response.read().decode("utf-8"))


def _iso(timestamp) -> str:
    return datetime.fromtimestamp(float(timestamp or 0), timezone.utc).isoformat().replace("+00:00", "Z")


def person_activity() -> list[dict]:
    try:
        events = _json("/api/events?label=person&limit=40")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError, ValueError):
        return []
    if not isinstance(events, list):
        return []
    items = []
    for event in events:
        name = event.get("camera")
        if name not in CAMERAS or event.get("label") != "person":
            continue
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        score = data.get("top_score")
        if not isinstance(score, (int, float)):
            score = data.get("score")
        event_id = event.get("id")
        items.append(
            {
                "id": event_id,
                "created_at": _iso(event.get("start_time")),
                "camera": CAMERAS[name],
                "camera_id": name,
                "behavior": "Person detected",
                "people": 1,
                "risk_level": "none",
                "risk_reason": f"{round(float(score) * 100)}% confidence" if isinstance(score, (int, float)) else "",
                "snapshot_url": f"/api/station/event/{event_id}/thumbnail.jpg",
            }
        )
    return items


def _send_upstream(handler, upstream, stream: bool) -> None:
    content_type = upstream.headers.get("Content-Type", "application/octet-stream")
    handler.send_response(HTTPStatus.OK)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Cache-Control", "no-store")
    if stream:
        handler.end_headers()
        try:
            while True:
                chunk = upstream.read(64 * 1024)
                if not chunk:
                    break
                handler.wfile.write(chunk)
                handler.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return
        return
    body = upstream.read()
    handler.send_header("Content-Length", str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)



def _go2rtc_origin() -> str:
    """Go2RTC MJPEG is only inside the Frigate container."""
    now = time.monotonic()
    cached = getattr(_go2rtc_origin, "value", "")
    if cached and now - getattr(_go2rtc_origin, "at", 0) < 30:
        return cached
    origin = "http://172.17.0.2:1984"
    try:
        ip = subprocess.check_output(
            [
                "/usr/bin/docker",
                "inspect",
                "-f",
                "{{range.NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
                "frigate",
            ],
            text=True,
            timeout=3,
        ).strip()
        if ip:
            origin = f"http://{ip}:1984"
    except (OSError, subprocess.SubprocessError):
        pass
    _go2rtc_origin.value = origin
    _go2rtc_origin.at = now
    return origin


def _proxy_direct(handler, url: str, stream: bool) -> bool:
    request = urllib.request.Request(
        url,
        headers={"Accept": "multipart/x-mixed-replace, image/jpeg, */*"},
    )
    try:
        upstream = urllib.request.urlopen(request, timeout=20)
    except urllib.error.HTTPError as error:
        handler.send_error_json(error.code, "Live stream failed")
        return True
    except (urllib.error.URLError, TimeoutError, OSError):
        handler.send_error_json(HTTPStatus.BAD_GATEWAY, "Live stream unavailable")
        return True
    try:
        _send_upstream(handler, upstream, stream)
    finally:
        upstream.close()
    return True


def _proxy_main_mjpeg(handler, name: str) -> bool:
    """PROFILE_1 preview at 5 fps. Full-rate 1080p MJPEG is too heavy here."""
    boundary = b"--frame\r\n"
    handler.send_response(HTTPStatus.OK)
    handler.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
    handler.send_header("Cache-Control", "no-store")
    handler.end_headers()
    origin = _go2rtc_origin()
    url = f"{origin}/api/frame.jpeg?src={urllib.parse.quote(name)}"
    try:
        while True:
            request = urllib.request.Request(url, headers={"Accept": "image/jpeg"})
            with urllib.request.urlopen(request, timeout=8) as upstream:
                frame = upstream.read()
            if not frame:
                break
            header = (
                b"Content-Type: image/jpeg\r\nContent-Length: "
                + str(len(frame)).encode()
                + b"\r\n\r\n"
            )
            handler.wfile.write(boundary + header + frame + b"\r\n")
            handler.wfile.flush()
            time.sleep(0.2)
    except (BrokenPipeError, ConnectionResetError, urllib.error.URLError, TimeoutError, OSError):
        return True
    return True


def _proxy(handler, path: str, stream: bool = False) -> bool:
    try:
        upstream = _open(path, timeout=20)
    except urllib.error.HTTPError as error:
        handler.send_error_json(error.code, "Frigate request failed")
        return True
    except (urllib.error.URLError, TimeoutError, OSError):
        handler.send_error_json(HTTPStatus.BAD_GATEWAY, "Frigate unavailable")
        return True
    try:
        _send_upstream(handler, upstream, stream)
    finally:
        upstream.close()
    return True


def _review(handler, name: str) -> bool:
    now = datetime.now(timezone.utc).timestamp()
    try:
        raw = _json(f"/api/events?camera={name}&limit=200&after={now - 24 * 3600:.3f}")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError, ValueError):
        raw = []
    events = []
    if isinstance(raw, list):
        for event in raw:
            if event.get("camera") != name or not event.get("has_clip"):
                continue
            start = float(event.get("start_time") or 0)
            end = float(event.get("end_time") or min(now, start + 20))
            if end <= start:
                end = start + 1
            data = event.get("data") if isinstance(event.get("data"), dict) else {}
            score = data.get("top_score") if isinstance(data.get("top_score"), (int, float)) else data.get("score")
            events.append(
                {
                    "id": event.get("id"),
                    "label": event.get("label") or "event",
                    "start": start,
                    "end": end,
                    "score": score if isinstance(score, (int, float)) else None,
                    "snapshot": f"/api/station/event/{event.get('id')}/thumbnail.jpg",
                    "clip": f"/api/station/event/{event.get('id')}/clip.mp4",
                }
            )
    events.sort(key=lambda item: item["start"])
    handler.send_json({"camera": name, "name": CAMERAS[name], "now": now, "events": events})
    return True


def handle(handler, path: str) -> bool:
    if match := re.fullmatch(r"/api/station/camera/([^/]+)/live\.mjpeg", path):
        name = camera_id(match.group(1))
        if name is None:
            handler.send_error_json(HTTPStatus.NOT_FOUND, "Camera not found")
            return True
        return _proxy_main_mjpeg(handler, name)
    if match := re.fullmatch(r"/api/station/camera/([^/]+)/latest\.jpg", path):
        name = camera_id(match.group(1))
        if name is None:
            handler.send_error_json(HTTPStatus.NOT_FOUND, "Camera not found")
            return True
        return _proxy_direct(handler, f"{_go2rtc_origin()}/api/frame.jpeg?src={urllib.parse.quote(name)}", False)
    if match := re.fullmatch(r"/api/station/camera/([^/]+)/review", path):
        name = camera_id(match.group(1))
        if name is None:
            handler.send_error_json(HTTPStatus.NOT_FOUND, "Camera not found")
            return True
        return _review(handler, name)
    if match := re.fullmatch(r"/api/station/camera/([^/]+)/clip\.mp4", path):
        name = camera_id(match.group(1))
        if name is None:
            handler.send_error_json(HTTPStatus.NOT_FOUND, "Camera not found")
            return True
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(handler.path).query)
        try:
            start = float((query.get("start") or [""])[0])
            end = float((query.get("end") or [""])[0])
        except (TypeError, ValueError):
            handler.send_error_json(HTTPStatus.BAD_REQUEST, "Invalid clip range")
            return True
        if not (end > start) or end - start > 3600:
            handler.send_error_json(HTTPStatus.BAD_REQUEST, "Invalid clip range")
            return True
        return _proxy(handler, f"/api/{name}/start/{start:.3f}/end/{end:.3f}/clip.mp4", stream=True)
    if match := re.fullmatch(r"/api/station/event/([^/]+)/thumbnail\.jpg", path):
        return _proxy(handler, f"/api/events/{urllib.parse.unquote(match.group(1))}/thumbnail.jpg")
    if match := re.fullmatch(r"/api/station/event/([^/]+)/clip\.mp4", path):
        return _proxy(handler, f"/api/events/{urllib.parse.unquote(match.group(1))}/clip.mp4", stream=True)
    return False
