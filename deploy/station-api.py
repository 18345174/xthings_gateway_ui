#!/usr/bin/env python3
"""Small same-origin API/BFF for the Xthings Station POC UI."""

from __future__ import annotations

import frigate_bridge

import base64
import calendar
import hashlib
import json
import struct
import gzip
import mimetypes
import os
import re
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from dataclasses import dataclass
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import station_store

import websocket


HA_BASE = "http://127.0.0.1:8123"
HA_WS = "ws://127.0.0.1:8123/api/websocket"
MATTER_HOST = "127.0.0.1"
MATTER_PORT = 5580
ZWAVE_HOST = "127.0.0.1"
ZWAVE_PORT = 3000
ZWAVE_WS = f"ws://{ZWAVE_HOST}:{ZWAVE_PORT}"
ZWAVE_SETTINGS_FILE = Path(
    os.getenv(
        "STATION_ZWAVE_SETTINGS_FILE",
        "/opt/xthings-station/data/zwave/settings.json",
    )
)
ZWAVE_OPTIONS_FILE = Path(
    os.getenv(
        "STATION_ZWAVE_OPTIONS_FILE",
        "/var/lib/zwave-js-server/options.js",
    )
)
USER_METADATA_FILE = Path("/opt/xthings-station/data/zwave/user-metadata.json")


AREAS_FILE = Path("/opt/xthings-station/data/areas.json")
DEFAULT_AREAS = ["Unassigned"]


def read_area_store() -> dict:
    try:
        data = station_store.read_area_blob()
    except OSError:
        data = {}
    areas = []
    for name in data.get("areas") if isinstance(data.get("areas"), list) else []:
        text = str(name).strip()[:80]
        if text and text not in areas:
            areas.append(text)
    if not areas:
        areas = list(DEFAULT_AREAS)
    default = str(data.get("default") or "").strip()
    if default not in areas:
        default = areas[-1]
        areas = [default, *[item for item in areas if item != default]]
    assignments = {}
    raw_assignments = data.get("assignments") if isinstance(data.get("assignments"), dict) else {}
    for key, value in raw_assignments.items():
        area = str(value).strip()
        if area in areas:
            assignments[str(key)] = area
    return {"areas": areas, "assignments": assignments, "default": default}


def write_area_store(store: dict) -> None:
    station_store.write_area_blob(store)


def device_area(device_id: str, fallback: str = "") -> str:
    store = read_area_store()
    assigned = store["assignments"].get(device_id)
    if assigned:
        return assigned
    fallback = str(fallback or "").strip()
    return fallback if fallback in store["areas"] else store["default"]


def clean_area_name(value: object) -> str:
    name = str(value or "").strip()
    if not name or len(name) > 80:
        raise ValueError("Room name must be 1 to 80 characters")
    return name


def add_station_area(name: object) -> dict:
    store = read_area_store()
    area = clean_area_name(name)
    if area not in store["areas"]:
        store["areas"].append(area)
        write_area_store(store)
    return {"areas": store["areas"], "default_area": store["default"]}


def rename_station_area(previous: object, name: object) -> dict:
    store = read_area_store()
    source = clean_area_name(previous)
    target = clean_area_name(name)
    if source not in store["areas"]:
        raise ValueError("Room not found")
    if target != source:
        if target in store["areas"]:
            raise ValueError("Room already exists")
        store["areas"] = [target if item == source else item for item in store["areas"]]
        store["assignments"] = {key: target if value == source else value for key, value in store["assignments"].items()}
        if store.get("default") == source:
            store["default"] = target
        write_area_store(store)
    return {"areas": store["areas"], "default_area": store["default"]}


def delete_station_area(name: object) -> dict:
    store = read_area_store()
    area = clean_area_name(name)
    if area == store.get("default"):
        raise ValueError("The default room cannot be removed")
    if area not in store["areas"]:
        raise ValueError("Room not found")
    store["areas"] = [item for item in store["areas"] if item != area]
    store["assignments"] = {key: value for key, value in store["assignments"].items() if value != area}
    write_area_store(store)
    return {"areas": store["areas"], "default_area": store["default"]}


def assign_device_area(device_id: str, area: object) -> dict:
    store = read_area_store()
    name = clean_area_name(area)
    if name not in store["areas"]:
        raise ValueError("Choose an existing room")
    if name == store.get("default"):
        store["assignments"].pop(device_id, None)
    else:
        store["assignments"][device_id] = name
    write_area_store(store)
    return {"id": device_id, "area": name, "areas": store["areas"], "default_area": store["default"]}


DIAGNOSTIC_EVENT_FILE = Path("/opt/xthings-station/data/zwave/notification-diagnostic.jsonl")
_fingerprint_learn = {}
DEVICE_LOG_FILE = Path(
    os.getenv(
        "STATION_ZWAVE_LOG_FILE",
        "/opt/xthings-station/data/zwave/device-log.jsonl",
    )
)
ZWAVE_CACHE_DIR = Path(os.getenv("STATION_ZWAVE_CACHE_DIR", "/opt/gateway-runtime/cache"))
S2_KEY_NAMES = ("S2_AccessControl", "S2_Authenticated", "S2_Unauthenticated")
UI_DIR = Path(os.getenv("STATION_UI_DIR", "/opt/xthings-station/station-ui"))
ENV_FILE = Path(
    os.getenv(
        "STATION_HA_ENV_FILE",
        "/opt/xthings-station/secrets/home-assistant-poc.env",
    )
)
PORT = int(os.getenv("STATION_PORT", "4180"))
STARTED_AT = time.monotonic()
ZWAVE_INCLUSION_TIMEOUT = int(os.getenv("STATION_ZWAVE_INCLUSION_TIMEOUT", "300"))
ZWAVE_JS_SERVICE = "zwave-js-server.service"


def restart_zwave_js_server() -> dict[str, str]:
    try:
        subprocess.run(
            ["systemctl", "restart", ZWAVE_JS_SERVICE],
            check=True, capture_output=True, text=True, timeout=45,
        )
        status = subprocess.run(
            ["systemctl", "is-active", ZWAVE_JS_SERVICE],
            check=True, capture_output=True, text=True, timeout=10,
        ).stdout.strip()
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError) as error:
        raise RuntimeError("Unable to restart Z-Wave JS Server") from error
    if status != "active":
        raise RuntimeError("Z-Wave JS Server did not become active")
    return {"service": ZWAVE_JS_SERVICE, "status": status}


def read_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key] = value
    return values


@dataclass
class HAState:
    access_token: str
    refresh_token: str
    client_id: str


class HomeAssistant:
    def __init__(self) -> None:
        env: dict[str, str] = {}
        if ENV_FILE.is_file():
            try:
                env = read_env(ENV_FILE)
            except OSError:
                env = {}
        self.state = HAState(
            access_token=env.get("HA_POC_ACCESS_TOKEN", ""),
            refresh_token=env.get("HA_POC_REFRESH_TOKEN", ""),
            client_id=env.get("HA_POC_CLIENT_ID", "http://127.0.0.1:8123/"),
        )
        self._token_lock = threading.Lock()
        self._stream_lock = threading.RLock()
        self._stream_cache: dict[str, tuple[str, float]] = {}
        self._snapshot_lock = threading.Lock()
        self._snapshot_cache: dict[str, tuple[float, bytes]] = {}

    @property
    def available(self) -> bool:
        return bool(self.state.access_token or self.state.refresh_token)

    def _form_request(self, path: str, data: dict[str, str]) -> dict:
        encoded = urllib.parse.urlencode(data).encode()
        request = urllib.request.Request(
            HA_BASE + path,
            data=encoded,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=15) as response:
            return json.loads(response.read() or b"{}")

    def refresh_access_token(self) -> None:
        if not self.state.refresh_token:
            raise RuntimeError("Home Assistant token is not configured")
        with self._token_lock:
            result = self._form_request(
                "/auth/token",
                {
                    "grant_type": "refresh_token",
                    "refresh_token": self.state.refresh_token,
                    "client_id": self.state.client_id,
                },
            )
            self.state.access_token = result["access_token"]
            if result.get("refresh_token"):
                self.state.refresh_token = result["refresh_token"]
            values = read_env(ENV_FILE)
            values["HA_POC_ACCESS_TOKEN"] = self.state.access_token
            values["HA_POC_REFRESH_TOKEN"] = self.state.refresh_token
            ENV_FILE.write_text(
                "\n".join(f"{key}={value}" for key, value in values.items()) + "\n"
            )
            ENV_FILE.chmod(0o600)

    def request(
        self,
        path: str,
        *,
        method: str = "GET",
        payload: dict | None = None,
        retry: bool = True,
    ) -> bytes:
        if not self.available:
            raise RuntimeError("Home Assistant token is not configured")
        headers = {"Authorization": f"Bearer {self.state.access_token}"}
        data = None
        if payload is not None:
            data = json.dumps(payload).encode()
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(
            HA_BASE + path,
            data=data,
            headers=headers,
            method=method,
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code == HTTPStatus.UNAUTHORIZED and retry:
                self.refresh_access_token()
                return self.request(path, method=method, payload=payload, retry=False)
            raise

    def states(self) -> list[dict]:
        return json.loads(self.request("/api/states"))

    def config(self) -> dict:
        return json.loads(self.request("/api/config"))

    def snapshot(self, entity_id: str) -> bytes:
        now = time.monotonic()
        with self._snapshot_lock:
            cached = self._snapshot_cache.get(entity_id)
            if cached and now - cached[0] < 8:
                return cached[1]
            image = self.request(f"/api/camera_proxy/{urllib.parse.quote(entity_id)}")
            self._snapshot_cache[entity_id] = (time.monotonic(), image)
            return image

    def hls_url(self, entity_id: str, *, retry: bool = True) -> str:
        cache_key = entity_id
        now = time.monotonic()
        with self._stream_lock:
            cached = self._stream_cache.get(cache_key)
            if cached and cached[1] > now:
                return cached[0]

            ws = websocket.create_connection(HA_WS, timeout=15)
            try:
                initial = json.loads(ws.recv())
                if initial.get("type") != "auth_required":
                    raise RuntimeError("Unexpected Home Assistant WebSocket handshake")
                ws.send(
                    json.dumps(
                        {
                            "type": "auth",
                            "access_token": self.state.access_token,
                        }
                    )
                )
                auth = json.loads(ws.recv())
                if auth.get("type") == "auth_invalid":
                    self.refresh_access_token()
                    ws.close()
                    if retry:
                        return self.hls_url(entity_id, retry=False)
                    raise PermissionError("Home Assistant access token expired")
                if auth.get("type") != "auth_ok":
                    raise RuntimeError("Home Assistant WebSocket authentication failed")
                ws.send(
                    json.dumps(
                        {
                            "id": 1,
                            "type": "camera/stream",
                            "entity_id": entity_id,
                            "format": "hls",
                        }
                    )
                )
                result = json.loads(ws.recv())
                if result.get("id") != 1 or not result.get("success"):
                    raise RuntimeError(
                        f"Home Assistant could not open stream: {result.get('error')}"
                    )
                upstream = result["result"].get("url")
                if not isinstance(upstream, str) or not upstream:
                    raise RuntimeError("Home Assistant returned no HLS URL")
                parsed = urllib.parse.urlsplit(upstream)
                upstream_path = parsed.path or upstream
                if not upstream_path.startswith("/api/hls/"):
                    raise RuntimeError("Home Assistant returned an unsupported HLS URL")
                if parsed.query:
                    upstream_path += "?" + parsed.query
                proxied = "/api/station/ha-hls/" + upstream_path[len("/api/hls/"):]
                self._stream_cache[cache_key] = (proxied, now + 120)
                return proxied
            finally:
                ws.close()

    def drop_stream_cache(self, upstream_path: str) -> None:
        marker = "/api/hls/"
        token = upstream_path.split(marker, 1)[-1].split("/", 1)[0].split("?", 1)[0]
        if not token:
            return
        with self._stream_lock:
            stale = [key for key, (url, _expires) in self._stream_cache.items() if token in url]
            for key in stale:
                self._stream_cache.pop(key, None)


HA = HomeAssistant()


def timestamp() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


class ZwaveInclusionJob:
    """Owns one Z-Wave JS WebSocket connection during inclusion or exclusion."""

    terminal_states = {"completed", "failed", "cancelled"}

    def __init__(
        self,
        name: str,
        area: str,
        security_mode: str,
        operation: str = "inclusion",
        pairing_mode: str = "classic",
        qr_code: str = "",
    ) -> None:
        self.id = uuid.uuid4().hex
        self.operation = operation
        self.pairing_mode = pairing_mode
        self.qr_code = qr_code
        self.name = name
        self.area = area
        self.security_mode = security_mode
        self.status = "starting"
        self.phase = "connecting"
        self.message = "Connecting to the Z-Wave controller"
        self.node_id: int | None = None
        self.device_class: str | None = None
        self.transport: str | None = None
        self.command_classes: list[str] = []
        self.capabilities: list[str] = []
        self.interview_progress = 0
        self.requested_security_classes: list[int] = []
        self.dsk: str | None = None
        self.error: str | None = None
        self.created_at = timestamp()
        self.updated_at = self.created_at
        self._lock = threading.RLock()
        self._send_lock = threading.Lock()
        self._stop_requested = False
        self._ws = None
        self._thread = threading.Thread(
            target=self._run,
            name=f"zwave-inclusion-{self.id[:8]}",
            daemon=True,
        )

    def start(self) -> None:
        self._thread.start()

    def _update(self, *, status: str | None = None, phase: str | None = None, **values) -> None:
        with self._lock:
            if status is not None:
                self.status = status
            if phase is not None:
                self.phase = phase
            for key, value in values.items():
                setattr(self, key, value)
            self.updated_at = timestamp()

    def public_state(self) -> dict:
        with self._lock:
            return {
                "id": self.id,
                "protocol": "Z-Wave",
                "operation": self.operation,
                "pairing_mode": self.pairing_mode,
                "status": self.status,
                "phase": self.phase,
                "message": self.message,
                "node_id": self.node_id,
                "name": self.name,
                "area": self.area,
                "security_mode": self.security_mode,
                "device_class": self.device_class,
                "transport": self.transport,
                "command_classes": list(self.command_classes),
                "capabilities": list(self.capabilities),
                "interview_progress": self.interview_progress,
                "requested_security_classes": list(self.requested_security_classes),
                "dsk": self.dsk,
                "error": self.error,
                "created_at": self.created_at,
                "updated_at": self.updated_at,
            }

    def _send(self, payload: dict) -> None:
        with self._lock:
            ws = self._ws
        if ws is None:
            raise RuntimeError("Z-Wave inclusion connection is not available")
        with self._send_lock:
            ws.send(json.dumps(payload))

    def _finish(self, status: str, phase: str, message: str, error: str | None = None) -> None:
        self._update(status=status, phase=phase, message=message, error=error)

    @staticmethod
    def _result_error(message: dict, fallback: str) -> str:
        return (
            message.get("zwaveErrorMessage")
            or message.get("message")
            or message.get("errorCode")
            or fallback
        )

    def cancel(self) -> dict:
        with self._lock:
            if self.status in self.terminal_states:
                return self.public_state()
            self._stop_requested = True
            self.status = "cancelling"
            self.phase = "cancelling"
            self.message = (
                "Stopping controller exclusion"
                if self.operation == "exclusion"
                else "Stopping controller inclusion"
            )
            self.updated_at = timestamp()
        if (
            self.operation == "inclusion"
            and self.pairing_mode == "smart_start"
            and self.node_id is None
            and self.dsk
        ):
            command = "controller.unprovision_smart_start_node"
            command_payload = {"dskOrNodeId": self.dsk}
        else:
            command = (
                "controller.stop_exclusion"
                if self.operation == "exclusion"
                else "controller.stop_inclusion"
            )
            command_payload = {}
        try:
            self._send(
                {
                    "messageId": f"stop-{uuid.uuid4().hex}",
                    "command": command,
                    **command_payload,
                }
            )
        except Exception:
            self._finish(
                "cancelled",
                "cancelled",
                "Exclusion was cancelled" if self.operation == "exclusion" else "Inclusion was cancelled",
            )
        return self.public_state()

    def submit_pin(self, pin: str) -> dict:
        if not re.fullmatch(r"\d{5}", pin):
            raise ValueError("The device PIN must contain exactly five digits")
        with self._lock:
            if self.status != "pin_required":
                raise RuntimeError("The controller is not waiting for a device PIN")
            self.status = "authenticating"
            self.phase = "authenticating"
            self.message = "Verifying the device PIN with Security S2"
            self.updated_at = timestamp()
        self._send(
            {
                "messageId": f"pin-{uuid.uuid4().hex}",
                "command": "controller.validate_dsk_and_enter_pin",
                "pin": pin,
            }
        )
        return self.public_state()

    def _describe_node(self, node: dict) -> None:
        endpoint = (node.get("endpoints") or [{}])[0]
        device_class = endpoint.get("deviceClass") or {}
        generic = (device_class.get("generic") or {}).get("label") or "Unknown device"
        specific = (device_class.get("specific") or {}).get("label") or ""
        command_classes = sorted(
            {
                item.get("name", "")
                for item in endpoint.get("commandClasses") or []
                if item.get("name")
            }
        )
        generic_capabilities = {
            "Binary Switch": ["On / Off", "Network availability"],
            "Thermostat": ["Climate mode", "Target temperature", "Current temperature"],
            "Entry Control": ["Lock state", "Access control", "Battery"],
            "Binary Sensor": ["Sensor state", "Battery", "Device health"],
            "Multilevel Sensor": ["Sensor reading", "Battery", "Device health"],
            "Notification Sensor": ["Notifications", "Battery", "Device health"],
        }
        capabilities = generic_capabilities.get(
            generic,
            ["Paired node", "Live state", "Network availability"],
        )
        self._update(
            device_class=" / ".join(item for item in (generic, specific) if item),
            transport="Long Range" if int(node.get("nodeId", 0)) > 255 else "Z-Wave Plus",
            command_classes=command_classes,
            capabilities=capabilities,
        )

    def _set_node_metadata(self) -> None:
        # A second connection keeps the inclusion listener responsive. Both
        # commands update controller-owned metadata without waking a sleeping
        # battery device.
        commands = [
            (
                "node.set_name",
                {
                    "nodeId": self.node_id,
                    "name": self.name[:80],
                    "updateCC": False,
                },
            ),
            (
                "node.set_location",
                {
                    "nodeId": self.node_id,
                    "location": self.area[:80],
                    "updateCC": False,
                },
            ),
        ]
        ws = None
        try:
            ws = websocket.create_connection(ZWAVE_WS, timeout=8)
            version = json.loads(ws.recv())
            ws.send(
                json.dumps(
                    {
                        "messageId": "metadata-init",
                        "command": "initialize",
                        "schemaVersion": version["maxSchemaVersion"],
                    }
                )
            )
            while True:
                message = json.loads(ws.recv())
                if message.get("type") == "result" and message.get("messageId") == "metadata-init":
                    if not message.get("success"):
                        return
                    break
            for command, values in commands:
                message_id = f"metadata-{command}"
                ws.send(
                    json.dumps(
                        {
                            "messageId": message_id,
                            "command": command,
                            **values,
                        }
                    )
                )
                while True:
                    message = json.loads(ws.recv())
                    if (
                        message.get("type") == "result"
                        and message.get("messageId") == message_id
                    ):
                        break
        except Exception as error:
            print(f"Z-Wave node metadata update failed: {error}")
        finally:
            if ws is not None:
                ws.close()

    def _handle_event(self, message: dict) -> None:
        if self.status in self.terminal_states:
            return
        payload = message.get("event")
        if isinstance(payload, dict):
            message = payload
        source = message.get("source")
        event = message.get("event")
        if source == "controller":
            if self.operation == "exclusion":
                if event == "exclusion started":
                    self._update(
                        status="excluding",
                        phase="excluding",
                        message="Controller is listening to remove an old Z-Wave network association",
                    )
                elif event == "node found":
                    node = message.get("node") or {}
                    self._update(
                        status="device_found",
                        phase="device_found",
                        message="A device has announced itself for exclusion",
                        node_id=node.get("nodeId") or node.get("id"),
                    )
                elif event == "node removed":
                    node = message.get("node") or {}
                    removed_node_id = node.get("nodeId") or node.get("id") or self.node_id
                    try:
                        removed_node_id = int(removed_node_id)
                    except (TypeError, ValueError):
                        removed_node_id = 0
                    if removed_node_id > 1:
                        clear_removed_node_data(removed_node_id)
                    self._update(
                        status="completed",
                        phase="completed",
                        message="The device left its previous Z-Wave network and is ready to be included again",
                        node_id=node.get("nodeId") or node.get("id"),
                    )
                elif event in {"exclusion failed", "exclusion aborted"}:
                    self._finish(
                        "failed",
                        "exclusion_failed",
                        "The controller could not remove the device's old network association",
                        event.replace("_", " "),
                    )
                elif event == "exclusion stopped" and self.node_id is None:
                    if self._stop_requested:
                        self._finish("cancelled", "cancelled", "Exclusion was cancelled")
                return
            if event == "inclusion started":
                self._update(
                    status="listening",
                    phase="listening",
                    message="Controller is listening for a device",
                )
            elif event == "grant security classes":
                requested = message.get("requested") or {}
                classes = [
                    int(value)
                    for value in requested.get("securityClasses", [])
                    if isinstance(value, (int, str)) and str(value).lstrip("-").isdigit()
                ]
                self._update(
                    status="authenticating",
                    phase="granting_security",
                    message="Granting the security classes requested by the device",
                    requested_security_classes=classes,
                )
                self._send(
                    {
                        "messageId": f"grant-{uuid.uuid4().hex}",
                        "command": "controller.grant_security_classes",
                        "inclusionGrant": {
                            "securityClasses": classes,
                            "clientSideAuth": bool(requested.get("clientSideAuth")),
                        },
                    }
                )
            elif event == "validate dsk and enter pin":
                self._update(
                    status="pin_required",
                    phase="pin_required",
                    message="Enter the five-digit PIN printed on the device",
                    dsk=message.get("dsk"),
                )
            elif event == "node found":
                node = message.get("node") or {}
                self._update(
                    status="device_found",
                    phase="device_found",
                    message="A device has announced itself to the controller",
                    node_id=node.get("nodeId") or node.get("id"),
                )
            elif event == "node added":
                node = message.get("node") or {}
                node_id = node.get("nodeId") or node.get("id")
                self._update(
                    status="interviewing",
                    phase="interviewing",
                    message="Device joined; reading its capabilities",
                    node_id=node_id,
                )
                self._describe_node(node)
            elif event in {"inclusion failed", "inclusion aborted"}:
                self._finish(
                    "failed",
                    "inclusion_failed",
                    "The controller could not include the device",
                    event.replace("_", " "),
                )
            elif event == "inclusion stopped" and self.node_id is None:
                # Z-Wave JS emits this when Add Node mode ends, including just
                # before "node found" and the S2 DSK prompt. Only a user cancel
                # is final here; otherwise keep waiting for the device events.
                if self._stop_requested:
                    self._finish("cancelled", "cancelled", "Inclusion was cancelled")
        elif source == "node" and self.node_id is not None and message.get("nodeId") == self.node_id:
            if event in {"interview failed", "interview error"}:
                reason = message.get("error") or message.get("message") or "The device reported a temporary interview error"
                # Z-Wave JS can emit a transient interview failure before the
                # security bootstrap retries and the node becomes ready. Keep
                # listening so a later ready event can complete the job.
                self._update(
                    status="interviewing",
                    phase="interviewing",
                    message="Device interview reported an error; waiting for retry",
                    error=str(reason),
                )
            elif event == "interview progress":
                progress = message.get("progress")
                if isinstance(progress, (int, float)):
                    value = max(0, min(100, round(progress * 100 if progress <= 1 else progress)))
                    self._update(
                        interview_progress=value,
                        message=f"Reading device capabilities · {value}%",
                    )
            elif event == "ready":
                node_state = message.get("nodeState") or {}
                self._describe_node(node_state)
                self._update(
                    status="finalizing",
                    phase="saving_profile",
                    message="Interview complete; saving the device name and Area",
                    interview_progress=100,
                )
                self._set_node_metadata()
                self._finish(
                    "completed",
                    "completed",
                    "Device interview completed and its control profile is ready",
                )

    def _run(self) -> None:
        ws = None
        try:
            ws = websocket.create_connection(ZWAVE_WS, timeout=10)
            with self._lock:
                self._ws = ws
            hello = json.loads(ws.recv())
            if hello.get("type") != "version":
                raise RuntimeError("Unexpected Z-Wave JS server handshake")
            self._send(
                {
                    "messageId": "inclusion-initialize",
                    "command": "initialize",
                    "schemaVersion": hello["maxSchemaVersion"],
                }
            )
            while True:
                message = json.loads(ws.recv())
                if message.get("type") == "result" and message.get("messageId") == "inclusion-initialize":
                    if not message.get("success"):
                        raise RuntimeError("Z-Wave JS schema initialization failed")
                    break
            if self._stop_requested:
                self._finish(
                    "cancelled",
                    "cancelled",
                    "Exclusion was cancelled" if self.operation == "exclusion" else "Inclusion was cancelled",
                )
                return
            self._send(
                {
                    "messageId": "inclusion-listen",
                    "command": "start_listening",
                }
            )
            while True:
                message = json.loads(ws.recv())
                if message.get("type") == "result" and message.get("messageId") == "inclusion-listen":
                    if not message.get("success"):
                        raise RuntimeError("Z-Wave JS listening state request failed")
                    break
            if self._stop_requested:
                self._finish(
                    "cancelled",
                    "cancelled",
                    "Exclusion was cancelled" if self.operation == "exclusion" else "Inclusion was cancelled",
                )
                return
            if self.operation == "inclusion" and self.pairing_mode == "smart_start":
                self._run_smart_start(ws)
                return
            if self.operation == "exclusion":
                self._update(
                    status="excluding",
                    phase="excluding",
                    message="Controller is listening to remove an old Z-Wave network association",
                )
                self._send(
                    {
                        "messageId": "begin-exclusion",
                        "command": "controller.begin_exclusion",
                    }
                )
            else:
                strategy = 0 if self.security_mode == "s2" else 3 if self.security_mode == "s0" else 2
                self._update(
                    status="listening",
                    phase="listening",
                    message="Controller is listening for a device",
                )
                self._send(
                    {
                        "messageId": "begin-inclusion",
                        "command": "controller.begin_inclusion",
                        "options": {"strategy": strategy},
                    }
                )
            deadline = time.monotonic() + ZWAVE_INCLUSION_TIMEOUT
            ws.settimeout(2)
            while time.monotonic() < deadline:
                if self.status in self.terminal_states:
                    return
                try:
                    message = json.loads(ws.recv())
                except websocket.WebSocketTimeoutException:
                    continue
                if message.get("type") == "result":
                    if message.get("messageId") in {"begin-inclusion", "begin-exclusion"}:
                        if not message.get("success") and self.node_id is None:
                            action = "exclusion" if self.operation == "exclusion" else "inclusion"
                            raise RuntimeError(
                                self._result_error(
                                    message,
                                    f"The controller rejected the {action} request",
                                )
                            )
                    elif str(message.get("messageId", "")).startswith("stop-"):
                        if message.get("success"):
                            self._finish(
                                "cancelled",
                                "cancelled",
                                "Exclusion was cancelled" if self.operation == "exclusion" else "Inclusion was cancelled",
                            )
                        else:
                            raise RuntimeError(
                                self._result_error(
                                    message,
                                    "The controller could not stop exclusion"
                                    if self.operation == "exclusion"
                                    else "The controller could not stop inclusion",
                                )
                            )
                    continue
                if message.get("type") == "event":
                    self._handle_event(message)
            if self.status not in self.terminal_states:
                if self.node_id is None and self._stop_requested:
                    self._finish(
                        "cancelled",
                        "cancelled",
                        "Exclusion was cancelled" if self.operation == "exclusion" else "Inclusion was cancelled",
                    )
                elif self.node_id is None:
                    self._finish(
                        "failed",
                        "timeout",
                        (
                            "No device entered exclusion mode before the timeout"
                            if self.operation == "exclusion"
                            else "No device entered inclusion mode before the timeout"
                        ),
                    )
                else:
                    self._finish(
                        "failed",
                        "interview_timeout",
                        "The device joined, but its capability interview did not finish",
                    )
        except Exception as error:
            if self._stop_requested:
                self._finish(
                    "cancelled",
                    "cancelled",
                    "Exclusion was cancelled" if self.operation == "exclusion" else "Inclusion was cancelled",
                )
            else:
                self._finish(
                    "failed",
                    "controller_error",
                    (
                        "Z-Wave exclusion failed"
                        if self.operation == "exclusion"
                        else "Z-Wave inclusion failed"
                    ),
                    str(error),
                )
            print(f"Z-Wave inclusion job {self.id} failed: {error}")
        finally:
            with self._lock:
                self._ws = None
            if ws is not None:
                ws.close()

    def _run_smart_start(self, ws: websocket.WebSocket) -> None:
        self._update(
            status="starting",
            phase="smart_start_provisioning",
            message="Registering the SmartStart QR code with the controller",
        )
        self._send(
            {
                "messageId": "provision-smart-start",
                "command": "controller.provision_smart_start_node",
                "entry": self.qr_code,
            }
        )
        while True:
            message = json.loads(ws.recv())
            if (
                message.get("type") == "result"
                and message.get("messageId") == "provision-smart-start"
            ):
                if not message.get("success"):
                    raise RuntimeError(
                        self._result_error(
                            message,
                            "Z-Wave JS rejected the SmartStart QR code",
                        )
                    )
                break
        self._send(
            {
                "messageId": "smart-start-entries",
                "command": "controller.get_provisioning_entries",
            }
        )
        while True:
            message = json.loads(ws.recv())
            if (
                message.get("type") == "result"
                and message.get("messageId") == "smart-start-entries"
            ):
                if not message.get("success"):
                    raise RuntimeError("Could not verify the SmartStart provisioning entry")
                entries = (message.get("result") or {}).get("entries") or []
                if entries:
                    self.dsk = entries[-1].get("dsk")
                break
        self._update(
            status="listening",
            phase="smart_start_listening",
            message="SmartStart QR stored. Power-cycle or activate the device now.",
        )
        deadline = time.monotonic() + ZWAVE_INCLUSION_TIMEOUT
        ws.settimeout(2)
        while time.monotonic() < deadline:
            if self.status in self.terminal_states:
                return
            try:
                message = json.loads(ws.recv())
            except websocket.WebSocketTimeoutException:
                continue
            if message.get("type") == "result":
                if str(message.get("messageId", "")).startswith("stop-"):
                    if message.get("success"):
                        self._finish("cancelled", "cancelled", "SmartStart pairing was cancelled")
                    else:
                        raise RuntimeError(
                            self._result_error(
                                message,
                                "The controller could not stop SmartStart pairing",
                            )
                        )
                continue
            if message.get("type") == "event":
                self._handle_event(message)
        if self.status in self.terminal_states:
            return
        if self._stop_requested:
            self._finish("cancelled", "cancelled", "SmartStart pairing was cancelled")
        elif self.node_id is None:
            self._finish(
                "failed",
                "timeout",
                "The SmartStart device did not join before the timeout",
            )
        else:
            self._finish(
                "failed",
                "interview_timeout",
                "The SmartStart device joined, but its capability interview did not finish",
            )


_zwave_job_lock = threading.Lock()
_zwave_job: ZwaveInclusionJob | None = None


def zwave_inclusion_state() -> dict | None:
    with _zwave_job_lock:
        job = _zwave_job
    return job.public_state() if job is not None else None


def start_zwave_inclusion(
    name: str,
    area: str,
    security_mode: str,
    *,
    operation: str = "inclusion",
    pairing_mode: str = "classic",
    qr_code: str = "",
) -> dict:
    global _zwave_job
    if security_mode not in {"s2", "s0", "insecure"}:
        raise ValueError("Unsupported Z-Wave inclusion security mode")
    if pairing_mode not in {"classic", "smart_start"}:
        raise ValueError("Unsupported Z-Wave pairing mode")
    if operation != "inclusion":
        pairing_mode = "classic"
        qr_code = ""
    elif pairing_mode == "smart_start":
        qr_code = "".join(qr_code.split())
        if not re.fullmatch(r"90\d{50,510}", qr_code):
            raise ValueError(
                "Enter the complete SmartStart QR payload. It starts with 90 and is at least 52 digits long."
            )
    else:
        qr_code = ""
    name = name.strip()[:80] or "New Z-Wave device"
    area = area.strip()[:80] or "Unassigned"
    with _zwave_job_lock:
        if _zwave_job is not None and _zwave_job.status not in ZwaveInclusionJob.terminal_states:
            raise RuntimeError("A Z-Wave inclusion job is already running")
        _zwave_job = ZwaveInclusionJob(
            name=name,
            area=area,
            security_mode=security_mode,
            operation=operation,
            pairing_mode=pairing_mode,
            qr_code=qr_code,
        )
        job = _zwave_job
        job.start()
        return job.public_state()


def tcp_health(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=1):
            return True
    except OSError:
        return False


def http_health(url: str) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=2) as response:
            return response.status < 500
    except OSError:
        return False


def _key_section_has(text: str, section: str, key: str) -> bool:
    match = re.search(rf"\b{re.escape(section)}\s*:\s*\{{", text)
    if not match:
        return False
    depth = 1
    index = match.end()
    while index < len(text) and depth:
        if text[index] == "{":
            depth += 1
        elif text[index] == "}":
            depth -= 1
        index += 1
    return re.search(rf"\b{re.escape(key)}\s*:", text[match.end() : index - 1]) is not None


def security_configuration() -> dict[str, bool]:
    """Report which security classes are configured, never the key bytes."""
    configured = {"s0": False, "s2": False, "long_range": False}
    try:
        settings = json.loads(ZWAVE_SETTINGS_FILE.read_text())
        zwave_settings = settings.get("zwave", settings)
        keys = zwave_settings.get("securityKeys") or {}
        long_range = zwave_settings.get("securityKeysLongRange") or {}
        configured = {
            "s0": bool(keys.get("S0_Legacy")),
            "s2": any(bool(keys.get(key)) for key in S2_KEY_NAMES),
            "long_range": any(bool(long_range.get(key)) for key in S2_KEY_NAMES),
        }
    except (OSError, ValueError, AttributeError):
        configured = {"s0": False, "s2": False, "long_range": False}
    if any(configured.values()):
        return configured
    try:
        text = ZWAVE_OPTIONS_FILE.read_text()
    except OSError:
        return configured
    return {
        "s0": _key_section_has(text, "securityKeys", "S0_Legacy"),
        "s2": any(_key_section_has(text, "securityKeys", key) for key in S2_KEY_NAMES),
        "long_range": any(
            _key_section_has(text, "securityKeysLongRange", key) for key in S2_KEY_NAMES
        ),
    }


def node_value(node: dict, command_class: int, property_name: str):
    for value in node.get("values") or []:
        if (
            isinstance(value, dict)
            and value.get("commandClass") == command_class
            and value.get("property") == property_name
        ):
            return value.get("value")
    return None


def lock_state_from_mode(mode: object) -> str:
    if mode == 255:
        return "locked"
    if mode in {0, 1, 16, 17, 32, 33}:
        return "unlocked"
    return "unknown"


def zwave_command(command: str, payload: dict, timeout: float = 12) -> dict:
    ws = websocket.create_connection(ZWAVE_WS, timeout=timeout)
    try:
        hello = json.loads(ws.recv())
        if hello.get("type") != "version":
            raise RuntimeError("Unexpected Z-Wave JS server handshake")
        ws.send(
            json.dumps(
                {
                    "messageId": "control-init",
                    "command": "initialize",
                    "schemaVersion": hello["maxSchemaVersion"],
                }
            )
        )
        while True:
            message = json.loads(ws.recv())
            if message.get("type") == "result" and message.get("messageId") == "control-init":
                if not message.get("success"):
                    raise RuntimeError("Z-Wave JS schema initialization failed")
                break
        message_id = f"control-{uuid.uuid4().hex}"
        ws.send(json.dumps({"messageId": message_id, "command": command, **payload}))
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            message = json.loads(ws.recv())
            if message.get("type") == "result" and message.get("messageId") == message_id:
                if not message.get("success"):
                    raise RuntimeError(
                        message.get("zwaveErrorMessage")
                        or message.get("message")
                        or "Z-Wave command failed"
                    )
                result = message.get("result")
                return result if isinstance(result, dict) else {"result": result}
        raise RuntimeError("Z-Wave command timed out")
    finally:
        ws.close()


FEATURE_ORDER = (
    ("Door Lock", "lock", "Lock", "lock"),
    ("Battery", "battery", "Battery", "meter"),
    ("Notification", "notification", "Notifications", "events"),
    ("Binary Switch", "switch", "Switch", "switch"),
    ("Multilevel Switch", "level", "Level", "level"),
    ("Thermostat Mode", "thermostat", "Climate", "thermostat"),
    ("Multilevel Sensor", "sensor", "Sensors", "meter"),
    ("Binary Sensor", "sensor-binary", "Contact", "meter"),
    ("User Code", "user-code", "User codes", "info"),
    ("User Credential", "user-credential", "User credentials", "info"),
    ("Configuration", "configuration", "Configuration", "info"),
    ("Firmware Update Meta Data", "firmware", "Firmware update", "info"),
    ("Manufacturer Specific", "identity", "Identity", "info"),
    ("Version", "version", "Version", "info"),
)
READING_COMMAND_CLASSES = {
    "lock": {98},
    "battery": {128},
    "notification": {113},
    "switch": {37},
    "level": {38},
    "sensor": {49},
    "sensor-binary": {48},
    "identity": {114},
    "version": {134},
    "configuration": {112},
}


def safe_device_reading(value: dict) -> dict | None:
    shown = value.get("value")
    if isinstance(shown, bool) or not isinstance(shown, (int, float, str)):
        return None
    if isinstance(shown, str) and len(shown) > 48:
        return None
    metadata = value.get("metadata") or {}
    states = metadata.get("states") or {}
    state_label = states.get(str(shown)) if isinstance(states, dict) else None
    label = metadata.get("label") or value.get("propertyKey") or value.get("property")
    if not isinstance(label, str):
        return None
    result = {
        "label": label[:80],
        "value": shown,
        "state": state_label if isinstance(state_label, str) else None,
    }
    unit = metadata.get("unit")
    if isinstance(unit, str) and unit.strip():
        result["unit"] = unit.strip()[:16]
    if "propertyKey" in value and isinstance(value.get("propertyKey"), (int, str)):
        result["property_key"] = value.get("propertyKey")
    if value.get("commandClass") == 112:
        parameter = value.get("property")
        if isinstance(parameter, bool) or not isinstance(parameter, int):
            return None
        result["parameter"] = parameter
        if not isinstance(result["label"], str) or not result["label"].strip():
            result["label"] = f"Parameter {parameter}"
        result["writeable"] = metadata.get("writeable") is not False
        description = metadata.get("description") or metadata.get("info")
        if isinstance(description, str) and description.strip():
            result["description"] = " ".join(description.split())[:240]
        for source, target in (("min", "min"), ("max", "max"), ("step", "step"), ("default", "default")):
            candidate = metadata.get(source)
            if isinstance(candidate, (int, float)) and not isinstance(candidate, bool):
                result[target] = candidate
        states = metadata.get("states") or {}
        if isinstance(states, dict) and 0 < len(states) <= 16:
            options = []
            for key, label in states.items():
                try:
                    option_value = int(key)
                except (TypeError, ValueError):
                    continue
                if isinstance(label, str):
                    options.append({"value": option_value, "label": label[:80]})
            if options:
                result["options"] = options
    return result


def device_features(node: dict, command_classes: set[str]) -> list[dict]:
    readings_by_feature: dict[str, list[dict]] = {}
    for value in node.get("values") or []:
        if not isinstance(value, dict):
            continue
        for feature_id, command_ids in READING_COMMAND_CLASSES.items():
            if value.get("commandClass") not in command_ids:
                continue
            reading = safe_device_reading(value)
            if reading is None:
                continue
            bucket = readings_by_feature.setdefault(feature_id, [])
            limit = 40 if feature_id == "configuration" else 8
            if len(bucket) < limit:
                bucket.append(reading)
    features = []
    for class_name, feature_id, title, kind in FEATURE_ORDER:
        if class_name not in command_classes:
            continue
        features.append(
            {
                "id": feature_id,
                "title": title,
                "kind": kind,
                "command_class": class_name,
                "readings": readings_by_feature.get(feature_id, []),
            }
        )
    return features


def numeric_stat(statistics: dict, key: str):
    value = statistics.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value


_DEVICE_LOG_LOCK = threading.Lock()
_reported_lock = {}
_command_until = {}
def ha_lock_log(event_label: str) -> str:
    return f"fired Notification CC 'notification' event 'Access Control': '{event_label}'"


ACCESS_CONTROL_EVENTS = {
    1: ("lock", ha_lock_log("Manual lock operation")),
    2: ("unlock", ha_lock_log("Manual unlock operation")),
    3: ("lock", ha_lock_log("RF lock operation")),
    4: ("unlock", ha_lock_log("RF unlock operation")),
    5: ("lock", ha_lock_log("Keypad lock operation")),
    6: ("unlock", ha_lock_log("Keypad unlock operation")),
    7: ("alert", ha_lock_log("Manual not fully locked operation")),
    8: ("alert", ha_lock_log("RF not fully locked operation")),
    9: ("lock", ha_lock_log("Auto lock locked operation")),
    10: ("alert", ha_lock_log("Auto lock not fully locked operation")),
    11: ("alert", ha_lock_log("Lock jammed")),
    12: ("event", ha_lock_log("All user codes deleted")),
    13: ("event", ha_lock_log("Single user code deleted")),
    14: ("event", ha_lock_log("New user code added")),
    15: ("alert", ha_lock_log("Duplicate user code rejected")),
    0x23: ("lock", ha_lock_log("Credential lock operation")),
    0x24: ("unlock", ha_lock_log("Credential unlock operation")),
    0x2F: ("alert", ha_lock_log("Credential access denied")),
    0x30: ("alert", ha_lock_log("Credential schedule inactive")),
    0x31: ("alert", ha_lock_log("Credential entry incomplete")),
    0x32: ("alert", ha_lock_log("Invalid credential used")),
}


def _cache_entry_matches_node(item: dict, node_id: int) -> bool:
    if item.get("node_id") == node_id:
        return True
    key = item.get("k")
    prefix = f"node.{node_id}."
    if isinstance(key, str):
        return key == f"node.{node_id}" or key.startswith(prefix)
    return isinstance(key, dict) and key.get("nodeId") == node_id


def _rewrite_jsonl_without_node(path: Path, node_id: int) -> None:
    if not path.is_file():
        return
    kept = []
    changed = False
    for line in path.read_text(encoding="utf-8").splitlines():
        try:
            item = json.loads(line)
        except json.JSONDecodeError:
            kept.append(line)
            continue
        if isinstance(item, dict) and _cache_entry_matches_node(item, node_id):
            changed = True
            continue
        kept.append(line)
    if not changed:
        return
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
    temporary.replace(path)


def _purge_node_cache(node_id: int) -> None:
    if not ZWAVE_CACHE_DIR.is_dir():
        return
    for path in ZWAVE_CACHE_DIR.glob("*.jsonl"):
        lock_dir = path.with_name(path.name + ".lock")
        acquired = False
        for _ in range(8):
            try:
                lock_dir.mkdir()
                acquired = True
                break
            except FileExistsError:
                time.sleep(0.05)
        if not acquired:
            continue
        try:
            _rewrite_jsonl_without_node(path, node_id)
        finally:
            try:
                lock_dir.rmdir()
            except OSError:
                pass


def clear_removed_node_data(node_id: int) -> None:
    """Remove Station-owned logs, configuration, and user data after Z-Wave exclusion."""
    if not isinstance(node_id, int) or node_id <= 1:
        return
    _pending_credential_usage.pop(node_id, None)
    _fingerprint_learn.pop(node_id, None)
    _reported_lock.pop(node_id, None)
    _command_until.pop(node_id, None)
    try:
        station_store.delete_node(node_id)
    except OSError:
        pass
    try:
        _rewrite_jsonl_without_node(DIAGNOSTIC_EVENT_FILE, node_id)
    except OSError:
        pass
    try:
        _purge_node_cache(node_id)
    except OSError:
        pass


def metadata_user_name(metadata: dict, user_id: int) -> str:
    value = metadata.get(str(user_id))
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        name = value.get("name") or value.get("user_name") or ""
        return name if isinstance(name, str) else ""
    return ""


def metadata_user_pin(metadata: dict, user_id: int) -> str:
    value = metadata.get(str(user_id))
    if not isinstance(value, dict):
        return ""
    pin = value.get("pin")
    return pin if isinstance(pin, str) and re.fullmatch(r"[0-9]{4,10}", pin) else ""


def save_node_user_metadata(node_id: int, metadata: dict) -> None:
    station_store.save_user_metadata(node_id, metadata)


def ensure_station_pin(node_id: int, user_id: int, name: str) -> str:
    metadata = read_user_metadata(node_id)
    pin = metadata_user_pin(metadata, user_id)
    if pin:
        return pin
    try:
        result = access_control_command(node_id, "get_credential_cached", {"credentialType": 1, "credentialSlot": user_id}, timeout=8)
        credential = result.get("credential", result.get("result", {}).get("credential", result.get("result")))
        data = credential.get("data") if isinstance(credential, dict) else None
    except Exception:
        return ""
    if not isinstance(data, str) or not re.fullmatch(r"[0-9]{4,10}", data):
        return ""
    metadata[str(user_id)] = {"name": metadata_user_name(metadata, user_id) or name, "pin": data}
    try:
        save_node_user_metadata(node_id, metadata)
    except OSError:
        pass
    return data


def read_user_metadata(node_id: int) -> dict:
    try:
        value = station_store.read_user_metadata(node_id)
        return value if isinstance(value, dict) else {}
    except OSError:
        return {}


def write_user_metadata(node_id: int, users: list[dict]) -> None:
    try:
        existing = read_user_metadata(node_id)
        if not isinstance(existing, dict):
            existing = {}
        metadata = {}
        if isinstance(existing.get("_credentials"), dict):
            metadata["_credentials"] = existing["_credentials"]
        for item in users:
            if not isinstance(item, dict):
                continue
            user_id = item.get("user_id", item.get("userId"))
            name = item.get("name", item.get("userName", ""))
            if not isinstance(user_id, int) or not name:
                continue
            metadata[str(user_id)] = {"name": name, "pin": metadata_user_pin(existing, user_id)}
        for item in users:
            if not isinstance(item, dict):
                continue
            user_id = item.get("user_id", item.get("userId"))
            name = item.get("name", item.get("userName", ""))
            credential_uuid = find_credential_uuid(item)
            if credential_uuid and isinstance(user_id, int):
                metadata.setdefault("_credentials", {})[credential_uuid] = {"user_id": user_id, "name": name}
        save_node_user_metadata(node_id, metadata)
    except OSError:
        pass


def append_device_log(node_id: int, kind: str, message: str, operation_method: str = "", user_id: int | None = None) -> None:
    if not operation_method:
        if "RF lock operation" in message or "RF unlock operation" in message:
            operation_method = "RF"
        elif "Keypad lock operation" in message or "Keypad unlock operation" in message or "Credential " in message:
            operation_method = "Keypad"
        elif "Manual lock operation" in message or "Manual unlock operation" in message:
            operation_method = "Manual"
        elif "Auto lock" in message:
            operation_method = "Auto Lock"
    try:
        recorded = station_store.append_activity(
            node_id,
            kind,
            message,
            operation_method,
            user_id if isinstance(user_id, int) else None,
            metadata_user_name(read_user_metadata(node_id), user_id) if isinstance(user_id, int) else "",
        )
    except OSError:
        return
    if recorded:
        queue_live_activity(recorded)


def find_credential_uuid(value) -> str | None:
    if isinstance(value, dict):
        for key in ("stored_credential", "storedCredential", "credential", "credentialData"):
            nested = value.get(key)
            found = find_credential_uuid(nested)
            if found:
                return found
        for key in ("uuid", "credentialUuid", "credential_uuid"):
            candidate = value.get(key)
            if isinstance(candidate, str) and 1 <= len(candidate) <= 128:
                return candidate.lower()
        for nested in value.values():
            found = find_credential_uuid(nested)
            if found:
                return found
    elif isinstance(value, str):
        try:
            return find_credential_uuid(json.loads(value))
        except (TypeError, ValueError, json.JSONDecodeError):
            return None
    elif isinstance(value, list):
        for nested in value:
            found = find_credential_uuid(nested)
            if found:
                return found
    return None


def pending_credential_user(node_id: int) -> int | None:
    pending = _pending_credential_usage.get(node_id)
    if not pending or time.monotonic() - pending[1] > 8:
        _pending_credential_usage.pop(node_id, None)
        return None
    credential_uuid = pending[0]
    direct_user_id = pending[2] if len(pending) > 2 else None
    metadata = read_user_metadata(node_id)
    item = metadata.get("_credentials", {}).get(credential_uuid, {})
    user_id = item.get("user_id") if isinstance(item, dict) else None
    _pending_credential_usage.pop(node_id, None)
    if isinstance(direct_user_id, int):
        return direct_user_id
    return user_id if isinstance(user_id, int) else None


def credential_slot_user(node_id: int, args: dict) -> int | None:
    # User Credential event parameters are:
    # user ID (2 bytes), operation (1), credential type (1), slot (2).
    parameters = args.get("parameters") or args.get("eventParameters") or {}
    data = parameters.get("data") if isinstance(parameters, dict) else None
    if not isinstance(data, list) or not data or not all(isinstance(byte, int) for byte in data):
        return None
    if len(data) >= 6:
        user_id = (data[0] << 8) | data[1]
        operation = data[2]
        credential_type = data[3]
        if operation != 1 or credential_type not in (1, 9):
            return None
        metadata = read_user_metadata(node_id)
        user = metadata.get(str(user_id))
        if isinstance(user, str) and user.strip():
            return user_id
        if isinstance(user, dict) and (user.get("name") or user.get("user_name")):
            return user_id
        return None
    if len(data) == 1:
        slot = data[0]
        if not 1 <= slot <= 250:
            return None
        metadata = read_user_metadata(node_id)
        user = metadata.get(str(slot))
        if isinstance(user, str) and user.strip():
            return slot
        if isinstance(user, dict) and (user.get("name") or user.get("user_name")):
            return slot
    return None


def find_event_user_id(value) -> int | None:
    if isinstance(value, dict):
        for key in ("userId", "user_id", "destinationUserId", "user ID", "user id", "credentialSlot", "credential_slot", "slotId", "slot_id"):
            candidate = value.get(key)
            if isinstance(candidate, int) and 1 <= candidate <= 250:
                return candidate
        for nested in value.values():
            found = find_event_user_id(nested)
            if found is not None:
                return found
    elif isinstance(value, str):
        try:
            return find_event_user_id(json.loads(value))
        except (TypeError, ValueError, json.JSONDecodeError):
            return None
    elif isinstance(value, list):
        for nested in value:
            found = find_event_user_id(nested)
            if found is not None:
                return found
    return None


def access_operation_method(code: int) -> str:
    return {1: "Manual", 2: "Manual", 3: "RF", 4: "RF", 5: "Keypad", 6: "Keypad", 9: "Auto Lock", 0x23: "Keypad", 0x24: "Keypad"}.get(code, "Device event")


def record_notification_diagnostic(event: dict) -> None:
    if event.get("source") != "node":
        return
    args = event.get("args") or {}
    def shape(value):
        if isinstance(value, dict):
            return {str(key): shape(child) for key, child in value.items()}
        if isinstance(value, list):
            return [shape(value[0])] if value else []
        return type(value).__name__
    item = {
        "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "node_id": event.get("nodeId"),
        "event": event.get("event"),
        "cc_id": event.get("ccId"),
        "label": args.get("label") if isinstance(args.get("label"), str) else "",
        "type": args.get("type"),
        "event_code": args.get("event"),
        "args_shape": shape(args),
    }
    try:
        DIAGNOSTIC_EVENT_FILE.parent.mkdir(parents=True, exist_ok=True)
        with DIAGNOSTIC_EVENT_FILE.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(item, ensure_ascii=False) + "\n")
    except OSError:
        pass


def notice_from_notification_value(args: dict) -> tuple[str, str] | None:
    if args.get("commandClass") not in (113, "113") and args.get("commandClassName") != "Notification":
        return None
    names = {args.get("propertyName"), args.get("property"), args.get("propertyKeyName"), args.get("propertyKey")}
    new_value = args.get("newValue")
    if isinstance(new_value, dict):
        new_value = new_value.get("value", new_value.get("event"))
    try:
        code = int(new_value)
    except (TypeError, ValueError):
        return None
    if "Power Management" in names or "Power status" in names:
        return ("Power on", "Power Management") if code == 1 else None
    if "Home Security" in names:
        return ("Tamper, invalid code", "Home Security") if code == 4 else None
    if "Sensor status" in names or "Water Alarm" in names:
        if code in (1, 2):
            return ("Water leak detected", "Water Alarm")
        if code == 0:
            try:
                previous = int(args.get("prevValue"))
            except (TypeError, ValueError):
                previous = None
            if previous in (1, 2):
                return ("Water leak cleared", "Water Alarm")
        return None
    return None


def record_lock_notification(message: dict) -> None:
    if message.get("type") != "event":
        return
    event = message.get("event") or {}
    record_notification_diagnostic(event)
    if event.get("source") != "node":
        return
    args = event.get("args") or {}
    node_id = event.get("nodeId")
    if not isinstance(node_id, int):
        return
    if live_event_matters(event, args):
        schedule_live_snapshot(node_id)
    if event.get("event") in ("credential learn progress", "credential learn completed"):
        user_id = args.get("userId")
        credential_type = args.get("credentialType")
        slot = args.get("credentialSlot")
        if isinstance(user_id, int) and credential_type == 9 and isinstance(slot, int):
            previous = _fingerprint_learn.get(node_id)
            if not isinstance(previous, dict):
                previous = {}
            learn_status = args.get("status")
            if learn_status == 1 or (event.get("event") == "credential learn completed" and args.get("success") is True):
                state = "completed"
            elif learn_status in (3, 4, 254, 255) or (event.get("event") == "credential learn completed" and args.get("success") is False):
                state = "failed"
            else:
                state = "learning"
            _fingerprint_learn[node_id] = {
                "user_id": user_id,
                "slot": slot,
                "status": state,
                "learn_status": learn_status,
                "steps_remaining": args.get("stepsRemaining") if isinstance(args.get("stepsRemaining"), int) else 0,
                "replacing": bool(previous.get("replacing")),
                "updated_at": time.time(),
            }
            if state == "completed" and previous.get("status") != "completed":
                append_device_log(node_id, "fingerprint_add", "Fingerprint replaced" if previous.get("replacing") else "Fingerprint added", "Fingerprint", user_id)
        return
    credential_uuid = find_credential_uuid(args)
    if credential_uuid:
        direct_user_id = find_event_user_id(args)
        _pending_credential_usage[node_id] = (credential_uuid, time.monotonic(), direct_user_id)
    is_access_control = args.get("type") in (6, "6") or args.get("label") == "Access Control"
    if event.get("event") == "notification" and not is_access_control:
        try:
            code = int(args.get("event"))
        except (TypeError, ValueError):
            return
        if code <= 0:
            return
        try:
            note_type = int(args.get("type"))
        except (TypeError, ValueError):
            note_type = None
        titles = {
            (8, 1): "Power on",
            (7, 4): "Tamper, invalid code",
        }
        event_label = args.get("eventLabel")
        label = args.get("label")
        text = titles.get((note_type, code))
        if not text and isinstance(event_label, str) and event_label.strip():
            text = event_label.strip()
        if not text and isinstance(label, str) and label.strip():
            text = label.strip()
        method = label.strip() if isinstance(label, str) and label.strip() else "Notification"
        append_device_log(node_id, "notice", text or "Device notification", method, None)
        return
    if event.get("event") != "notification" or not is_access_control:
        if event.get("event") in ("value updated", "value added"):
            notice = notice_from_notification_value(args)
            if notice:
                text, method = notice
                append_device_log(node_id, "notice", text, method, None)
                return
            if args.get("commandClass") in (37, "37") and args.get("property") == "currentValue":
                reported = switch_reported_bool(args.get("newValue"))
                if reported is not None and reported != switch_reported_bool(args.get("prevValue")):
                    record_switch_notice(node_id, reported)
                    return
        label = args.get("label")
        if not isinstance(label, str) or not label.strip():
            label = event.get("event") or "Device event"
        text = f"设备事件 · {label.strip()[:100]}"
        append_device_log(node_id, "event", text)
        return
    try:
        code = int(args.get("event"))
    except (TypeError, ValueError):
        return
    if code <= 0:
        return
    mapped = ACCESS_CONTROL_EVENTS.get(code)
    if mapped is None:
        mapped = ("event", ha_lock_log("Access control event"))
    kind, text = mapped
    operation_method = access_operation_method(code)
    event_parameters = args.get("eventParameters") or args.get("parameters") or {}
    event_data = event_parameters.get("data") if isinstance(event_parameters, dict) else None
    if isinstance(event_data, list) and len(event_data) >= 4 and event_data[3] == 9:
        operation_method = "Fingerprint"
    user_id = find_event_user_id(event_parameters or args)
    if code in (0x23, 0x24):
        if user_id is None:
            try:
                user_id = credential_slot_user(node_id, args)
            except Exception:
                user_id = None
        if user_id is None:
            try:
                user_id = pending_credential_user(node_id)
            except Exception:
                user_id = None
        append_device_log(node_id, kind, text, operation_method, user_id)
        return
    if kind in {"lock", "unlock"}:
        note_lock_report(node_id, kind)
    append_device_log(node_id, kind, text, operation_method, user_id)


def note_lock_report(node_id: int, kind: str) -> None:
    if time.monotonic() < _command_until.get(node_id, 0):
        return
    state = "locked" if kind == "lock" else "unlocked"
    _reported_lock[node_id] = (state, time.monotonic())
    threading.Thread(target=refresh_lock_mode, args=(node_id, state), name="lock-refresh", daemon=True).start()


def refresh_lock_mode(node_id: int, expected: str) -> None:
    try:
        result = zwave_command(
            "node.poll_value",
            {
                "nodeId": node_id,
                "valueId": {"commandClass": 98, "endpoint": 0, "property": "currentMode"},
            },
            timeout=8,
        )
        value = result.get("value", result.get("result"))
        if lock_state_from_mode(value) == expected:
            current = _reported_lock.get(node_id)
            if current and current[0] == expected:
                _reported_lock.pop(node_id, None)
    except Exception:
        return


def apply_reported_lock(node_id: int, lock_state):
    reported = _reported_lock.get(node_id)
    if not reported:
        return lock_state
    state, reported_at = reported
    if time.monotonic() - reported_at > 20 or time.monotonic() < _command_until.get(node_id, 0):
        return lock_state
    if lock_state == state:
        _reported_lock.pop(node_id, None)
        return lock_state
    return state


def watch_lock_notifications() -> None:
    while True:
        ws = None
        try:
            ws = websocket.create_connection(ZWAVE_WS, timeout=10)
            ws.settimeout(30)
            hello = json.loads(ws.recv())
            if hello.get("type") != "version":
                raise RuntimeError("Unexpected Z-Wave JS server handshake")
            ws.send(json.dumps({
                "messageId": "log-init",
                "command": "initialize",
                "schemaVersion": hello["maxSchemaVersion"],
            }))
            while True:
                incoming = json.loads(ws.recv())
                if incoming.get("type") == "result" and incoming.get("messageId") == "log-init":
                    if not incoming.get("success"):
                        raise RuntimeError("Z-Wave log listener failed to initialize")
                    break
            ws.send(json.dumps({"messageId": "log-listen", "command": "start_listening"}))
            while True:
                try:
                    raw = ws.recv()
                except websocket.WebSocketTimeoutException:
                    continue
                if not raw:
                    break
                record_lock_notification(json.loads(raw))
        except Exception:
            time.sleep(3)
        finally:
            if ws is not None:
                try:
                    ws.close()
                except Exception:
                    pass


VISIBLE_DEVICE_LOG_KINDS = {"lock", "unlock", "alert", "notice", "fingerprint_add", "fingerprint_delete"}


def visible_device_log_entry(item: dict) -> dict | None:
    message = item.get("message")
    if not isinstance(message, str) or not message.strip():
        return None
    kind = item.get("kind") if isinstance(item.get("kind"), str) else "event"
    if kind not in VISIBLE_DEVICE_LOG_KINDS:
        return None
    stored_method = item.get("operation_method") or ""
    if stored_method == "Credential" and "Credential " in message:
        stored_method = "Keypad"
    if not stored_method:
        if "RF lock operation" in message or "RF unlock operation" in message:
            stored_method = "RF"
        elif "Keypad lock operation" in message or "Keypad unlock operation" in message:
            stored_method = "Keypad"
        elif "Manual lock operation" in message or "Manual unlock operation" in message:
            stored_method = "Manual"
        elif "Auto lock" in message:
            stored_method = "Auto Lock"
    user_id = item.get("user_id")
    return {
        "time": item.get("time"),
        "kind": kind,
        "message": message[:180],
        "operation_method": stored_method,
        "user_id": user_id if isinstance(user_id, int) else None,
        "user_name": item.get("user_name") if isinstance(item.get("user_name"), str) else "",
    }


def read_device_log(node_id: int) -> list[dict]:
    try:
        return station_store.activity_for_node(node_id, limit=40)
    except OSError:
        return []


def activity_events(devices: list[dict], limit: int = 100) -> list[dict]:
    """The newest activity rows for the page, not a full log for every device."""
    by_node = {
        device.get("node_id"): device
        for device in devices
        if isinstance(device.get("node_id"), int)
    }
    try:
        rows = station_store.recent_activity([*by_node, 0], limit=limit)
    except OSError:
        return []
    merged = []
    for entry in rows:
        if entry.get("node_id") == 0:
            device = {"id": "station", "name": "Station", "area": "", "control_type": "station"}
        else:
            device = by_node.get(entry.get("node_id"))
        if not device:
            continue
        merged.append(
            {
                "time": entry["time"],
                "node_id": entry["node_id"],
                "device_id": device.get("id") or f"zwave-node-{entry['node_id']}",
                "device_name": device.get("name") or f"Node {entry['node_id']}",
                "area": device.get("area") or "",
                "control_type": device.get("control_type") or "",
                "kind": entry["kind"],
                "message": entry["message"],
                "operation_method": entry["operation_method"],
                "user_name": entry["user_name"],
                "id": entry.get("id"),
                "reviewed": bool(entry.get("reviewed")),
            }
        )
    merged.sort(key=lambda entry: entry.get("time") or "", reverse=True)
    return merged


def access_control_command(node_id: int, command: str, payload: dict | None = None, timeout: int = 30) -> dict:
    body = {"nodeId": node_id}
    if payload:
        body.update(payload)
    return zwave_command(f"endpoint.access_control.{command}", body, timeout=timeout)


def _user_method(command_classes: list[str]) -> str:
    if "User Credential" in command_classes:
        return "credential"
    if "User Code" in command_classes:
        return "user_code"
    return "unsupported"


def sanitize_access_user(item: dict) -> dict:
    return {
        "user_id": item.get("userId"),
        "name": item.get("userName") or "",
        "active": bool(item.get("active")),
        "type": item.get("userType"),
        "credential_rule": item.get("credentialRule"),
        "expires_minutes": item.get("expiringTimeoutMinutes"),
    }


def cache_single_credential(node_id: int, user_id: int, name: str) -> None:
    try:
        result = access_control_command(node_id, "get_credential_cached", {"credentialType": 1, "credentialSlot": user_id}, timeout=15)
        credential = result.get("credential", result.get("result", {}).get("credential", result.get("result")))
        credential_uuid = find_credential_uuid(credential)
        if not credential_uuid:
            return
        metadata = read_user_metadata(node_id)
        metadata.setdefault("_credentials", {})[credential_uuid] = {"user_id": user_id, "name": name}
        save_node_user_metadata(node_id, metadata)
    except Exception:
        return


def cache_credential_uuid_map(node_id: int) -> None:
    try:
        result = access_control_command(node_id, "get_all_credentials_cached", timeout=15)
        credentials = result.get("credentials", result.get("result", {}).get("credentials", []))
        if not isinstance(credentials, list):
            return
        metadata = read_user_metadata(node_id)
        mapping = metadata.setdefault("_credentials", {})
        for credential in credentials:
            if not isinstance(credential, dict):
                continue
            credential_uuid = find_credential_uuid(credential)
            user_id = find_event_user_id(credential)
            if credential_uuid and isinstance(user_id, int):
                mapping[credential_uuid] = {"user_id": user_id, "name": metadata.get(str(user_id), "")}
        save_node_user_metadata(node_id, metadata)
    except Exception:
        return


def read_fingerprint_credentials(node_id: int) -> list[dict]:
    result = access_control_command(node_id, "get_credentials_by_type_cached", {"credentialType": 9}, timeout=15)
    credentials = result.get("credentials", result.get("result", {}).get("credentials", []))
    safe = []
    for item in credentials if isinstance(credentials, list) else []:
        if not isinstance(item, dict):
            continue
        user_id = item.get("userId", item.get("user_id"))
        slot = item.get("credentialSlot", item.get("slot"))
        if isinstance(user_id, int) and isinstance(slot, int):
            safe.append({"user_id": user_id, "slot": slot, "type": 9})
    return safe


def fingerprint_capability(node_id: int) -> dict:
    result = access_control_command(node_id, "get_credential_capabilities_cached", timeout=15)
    capabilities = result.get("capabilities", result.get("result", {}).get("capabilities", {}))
    supported = capabilities.get("supportedCredentialTypes", []) if isinstance(capabilities, dict) else []
    values = []
    if isinstance(supported, dict):
        values = [int(key) for key in supported.keys() if str(key).isdigit()]
    elif isinstance(supported, list):
        for item in supported:
            if isinstance(item, int):
                values.append(item)
            elif isinstance(item, dict):
                value = item.get("type", item.get("credentialType"))
                if isinstance(value, int):
                    values.append(value)
    return {"supported": 9 in values, "types": values}


def start_fingerprint_learn(node_id: int, user_id: int, slot: int | None, timeout: int | None, command_classes: list[str]) -> dict:
    if _user_method(command_classes) != "credential":
        raise RuntimeError("This lock does not expose User Credential CC")
    capability = fingerprint_capability(node_id)
    if not capability["supported"]:
        raise RuntimeError("This lock does not report FingerBiometric credential support")
    if not isinstance(user_id, int) or not 1 <= user_id <= 250:
        raise ValueError("User slot must be between 1 and 250")
    fingerprints = read_fingerprint_credentials(node_id)
    used = {item["slot"] for item in fingerprints}
    if slot is None:
        slot = next((candidate for candidate in range(1, 256) if candidate not in used), None)
    if not isinstance(slot, int) or not 1 <= slot <= 255:
        raise ValueError("Fingerprint slot must be between 1 and 255")
    body = {"userId": user_id, "credentialType": 9, "credentialSlot": slot}
    if isinstance(timeout, int):
        if not 5 <= timeout <= 120:
            raise ValueError("Fingerprint learning timeout must be between 5 and 120 seconds")
        body["timeout"] = timeout
    result = access_control_command(node_id, "start_credential_learn", body, timeout=30)
    _fingerprint_learn[node_id] = {
        "user_id": user_id,
        "slot": slot,
        "status": "learning",
        "learn_status": 0,
        "steps_remaining": None,
        "replacing": slot in used,
        "updated_at": time.time(),
    }
    return {"user_id": user_id, "slot": slot, "type": 9, "status": result.get("result", result.get("status", "started"))}


def cancel_fingerprint_learn(node_id: int, command_classes: list[str]) -> dict:
    if _user_method(command_classes) != "credential":
        raise RuntimeError("This lock does not expose User Credential CC")
    result = access_control_command(node_id, "cancel_credential_learn", timeout=30)
    current = _fingerprint_learn.get(node_id)
    if current:
        current["status"] = "cancelled"
        current["updated_at"] = time.time()
    return {"status": result.get("result", result.get("status", "cancelled"))}


def delete_fingerprint(node_id: int, user_id: int, slot: int, command_classes: list[str]) -> dict:
    if _user_method(command_classes) != "credential":
        raise RuntimeError("This lock does not expose User Credential CC")
    if not isinstance(user_id, int) or not 1 <= user_id <= 250:
        raise ValueError("User slot must be between 1 and 250")
    if not isinstance(slot, int) or not 1 <= slot <= 255:
        raise ValueError("Fingerprint slot must be between 1 and 255")
    result = access_control_command(node_id, "delete_credential", {"userId": user_id, "credentialType": 9, "credentialSlot": slot}, timeout=30)
    append_device_log(node_id, "fingerprint_delete", "Fingerprint removed", "Fingerprint", user_id)
    return {"user_id": user_id, "slot": slot, "type": 9, "status": result.get("result", result.get("status", "deleted"))}

def read_fingerprint_learn_status(node_id: int) -> dict:
    status = _fingerprint_learn.get(node_id)
    if not status or time.time() - status.get("updated_at", 0) > 120:
        return {"status": "idle"}
    return {key: value for key, value in status.items() if key != "updated_at"}


def read_node_users(node_id: int, command_classes: list[str]) -> dict:
    method = _user_method(command_classes)
    if method == "unsupported":
        return {"method": method, "users": []}
    if method == "credential":
        try:
            result = access_control_command(node_id, "get_users_cached", timeout=15)
            users = result.get("users", result.get("result", {}).get("users", []))
            safe_users = [sanitize_access_user(item) for item in users if isinstance(item, dict)]
            write_user_metadata(node_id, users)
            cache_credential_uuid_map(node_id)
            for user in safe_users:
                if isinstance(user.get('user_id'), int) and user.get('name'):
                    cache_single_credential(node_id, user['user_id'], user['name'])
            stored = read_user_metadata(node_id)
            for user in safe_users:
                user_id = user.get("user_id")
                if not isinstance(user_id, int):
                    continue
                if not user.get("name"):
                    user["name"] = metadata_user_name(stored, user_id)
                user["pin"] = ensure_station_pin(node_id, user_id, user.get("name") or "")
            return {"method": method, "users": safe_users, "fingerprints": read_fingerprint_credentials(node_id)}
        except Exception:
            return {"method": method, "users": []}
    return {"method": method, "users": []}


def set_lock_user_active(node_id: int, user_id: int, active: bool, command_classes: list[str]) -> dict:
    if not isinstance(user_id, int) or not 1 <= user_id <= 250:
        raise ValueError("User slot must be between 1 and 250")
    method = _user_method(command_classes)
    if method != "credential":
        raise RuntimeError("This lock does not expose User Credential user status control")
    access_control_command(
        node_id,
        "set_user",
        {"userId": user_id, "options": {"active": bool(active)}},
        timeout=30,
    )
    return {"user_id": user_id, "active": bool(active), "method": method}


def add_lock_user(node_id: int, payload: dict, command_classes: list[str]) -> dict:
    name = str(payload.get("name", "")).strip()
    pin = str(payload.get("pin", ""))
    user_id = payload.get("user_id", payload.get("slot"))
    if not name or len(name) > 32:
        raise ValueError("User name must be 1 to 32 characters")
    if not re.fullmatch(r"[0-9]{4,10}", pin):
        raise ValueError("PIN must contain 4 to 10 digits")
    if not isinstance(user_id, int) or not 1 <= user_id <= 250:
        raise ValueError("User slot must be between 1 and 250")
    method = _user_method(command_classes)
    if method == "unsupported":
        raise RuntimeError("This lock does not expose a supported user management command class")
    if method == "credential":
        access_control_command(node_id, "set_user", {"userId": user_id, "options": {"active": True, "userType": 0, "userName": name, "credentialRule": 1}}, timeout=30)
        access_control_command(node_id, "set_credential", {"userId": user_id, "credentialType": 1, "credentialSlot": user_id, "data": pin}, timeout=30)
        cache_single_credential(node_id, user_id, name)
    else:
        zwave_command("node.set_value", {"nodeId": node_id, "valueId": {"commandClass": 99, "endpoint": 0, "property": "userCode", "propertyKey": user_id}, "value": pin}, timeout=30)
    metadata = read_user_metadata(node_id)
    metadata[str(user_id)] = {"name": name, "pin": pin}
    try:
        save_node_user_metadata(node_id, metadata)
    except OSError:
        pass
    return {"user_id": user_id, "name": name, "method": method, "active": True}


def update_lock_user(node_id: int, user_id: int, payload: dict, command_classes: list[str]) -> dict:
    name = str(payload.get("name", "")).strip()
    pin = str(payload.get("pin", ""))
    active = bool(payload.get("active", True))
    if not name or len(name) > 32:
        raise ValueError("User name must be 1 to 32 characters")
    if not re.fullmatch(r"[0-9]{4,10}", pin):
        raise ValueError("PIN must contain 4 to 10 digits")
    if not isinstance(user_id, int) or not 1 <= user_id <= 250:
        raise ValueError("User slot must be between 1 and 250")
    method = _user_method(command_classes)
    if method == "unsupported":
        raise RuntimeError("This lock does not expose a supported user management command class")
    if method == "credential":
        access_control_command(node_id, "set_user", {"userId": user_id, "options": {"active": active, "userType": 0, "userName": name, "credentialRule": 1}}, timeout=30)
        access_control_command(node_id, "set_credential", {"userId": user_id, "credentialType": 1, "credentialSlot": user_id, "data": pin}, timeout=30)
        cache_single_credential(node_id, user_id, name)
    else:
        zwave_command("node.set_value", {"nodeId": node_id, "valueId": {"commandClass": 99, "endpoint": 0, "property": "userCode", "propertyKey": user_id}, "value": pin}, timeout=30)
    metadata = read_user_metadata(node_id)
    metadata[str(user_id)] = {"name": name, "pin": pin}
    try:
        save_node_user_metadata(node_id, metadata)
    except OSError:
        pass
    return {"user_id": user_id, "name": name, "active": active, "method": method}


def delete_lock_user(node_id: int, user_id: int, command_classes: list[str]) -> dict:
    if not isinstance(user_id, int) or not 1 <= user_id <= 250:
        raise ValueError("User slot must be between 1 and 250")
    method = _user_method(command_classes)
    if method != "credential":
        raise RuntimeError("This lock does not expose User Credential user removal")
    result = access_control_command(node_id, "delete_user", {"userId": user_id}, timeout=30)
    metadata = read_user_metadata(node_id)
    metadata.pop(str(user_id), None)
    credentials = metadata.get("_credentials")
    if isinstance(credentials, dict):
        for key, value in list(credentials.items()):
            if isinstance(value, dict) and value.get("user_id") == user_id:
                credentials.pop(key, None)
    try:
        save_node_user_metadata(node_id, metadata)
    except OSError:
        pass
    learning = _fingerprint_learn.get(node_id)
    if isinstance(learning, dict) and learning.get("user_id") == user_id:
        _fingerprint_learn.pop(node_id, None)
    return {"user_id": user_id, "status": result.get("result", result.get("status", "deleted"))}



def set_node_device_info(node_id: int, payload: dict) -> dict:
    if "name" not in payload and "area" not in payload:
        raise ValueError("Device name or room is required")
    result = {"node_id": node_id}
    if "name" in payload:
        name = str(payload.get("name") or "").strip()
        if not name or len(name) > 80:
            raise ValueError("Device name must be 1 to 80 characters")
        zwave_command("node.set_name", {"nodeId": node_id, "name": name, "updateCC": False}, timeout=15)
        result["name"] = name
        try:
            station_store.update_device_card(node_id, {"name": name})
        except OSError as error:
            print(f"device card update failed: {error}")
        try:
            LIVE.broadcast({"type": "update", "devices": [{"id": f"zwave-node-{node_id}", "node_id": node_id, "name": name}]})
        except Exception:
            pass
        schedule_live_snapshot(node_id)
    if "area" in payload:
        area = str(payload.get("area") or "").strip()
        if len(area) > 80:
            raise ValueError("Device room must be 80 characters or less")
        zwave_command("node.set_location", {"nodeId": node_id, "location": area, "updateCC": False}, timeout=15)
        result["area"] = area or "Unassigned"
    return result


_config_delivery: dict[tuple, dict] = {}
_config_delivery_lock = threading.Lock()


def deliver_queued_configuration(node_id: int, parameter_id: int, key: int | None) -> None:
    token = (node_id, parameter_id, key)
    while True:
        with _config_delivery_lock:
            pending = _config_delivery.get(token)
            if not pending:
                return
            numeric = pending["value"]
            pending["sent"] = numeric
        value_id = {"commandClass": 112, "endpoint": 0, "property": parameter_id}
        if key is not None:
            value_id["propertyKey"] = key
        try:
            zwave_command("node.set_value", {"nodeId": node_id, "valueId": value_id, "value": numeric}, timeout=86_400)
            append_device_log(node_id, "command", f"Configuration parameter {parameter_id} updated")
        except Exception:
            append_device_log(node_id, "alert", f"Configuration parameter {parameter_id} was not confirmed")
        with _config_delivery_lock:
            pending = _config_delivery.get(token)
            if not pending or pending.get("sent") == pending.get("value"):
                _config_delivery.pop(token, None)
                return


def queue_configuration_delivery(node_id: int, parameter_id: int, key: int | None, numeric: int) -> None:
    token = (node_id, parameter_id, key)
    with _config_delivery_lock:
        pending = _config_delivery.get(token)
        if pending:
            pending["value"] = numeric
            return
        _config_delivery[token] = {"value": numeric, "sent": None}
    threading.Thread(
        target=deliver_queued_configuration,
        args=(node_id, parameter_id, key),
        name=f"config-queue-{node_id}-{parameter_id}",
        daemon=True,
    ).start()


def set_zwave_configuration(node_id: int, parameter: object, value: object, readings: list[dict] | None = None, property_key: object = None, asleep: bool = False) -> dict:
    try:
        parameter_id = int(parameter)
    except (TypeError, ValueError) as error:
        raise ValueError("Configuration parameter must be an integer") from error
    if parameter_id < 0 or parameter_id > 65535:
        raise ValueError("Configuration parameter is out of range")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError("Configuration value must be an integer")
    if isinstance(value, float) and not value.is_integer():
        raise ValueError("Configuration value must be an integer")
    numeric = int(value)
    try:
        key = None if property_key is None else int(property_key)
    except (TypeError, ValueError) as error:
        raise ValueError("Configuration property key must be an integer") from error
    known = next((item for item in (readings or []) if item.get("parameter") == parameter_id and item.get("property_key") == key), None)
    if readings and known is None:
        raise ValueError("Unknown configuration parameter")
    if known and known.get("writeable") is False:
        raise ValueError("This configuration parameter is read-only")
    minimum = known.get("min") if known else None
    maximum = known.get("max") if known else None
    if isinstance(minimum, (int, float)) and not isinstance(minimum, bool) and numeric < minimum:
        raise ValueError("Configuration value is below the minimum")
    if isinstance(maximum, (int, float)) and not isinstance(maximum, bool) and numeric > maximum:
        raise ValueError("Configuration value is above the maximum")
    if asleep:
        queue_configuration_delivery(node_id, parameter_id, key, numeric)
        append_device_log(node_id, "command", f"Configuration parameter {parameter_id} queued until wake")
        return {"node_id": node_id, "parameter": parameter_id, "value": numeric, "accepted": True, "queued": True}
    result = zwave_command(
        "node.set_value",
        {
            "nodeId": node_id,
            "valueId": {"commandClass": 112, "endpoint": 0, "property": parameter_id, **({} if key is None else {"propertyKey": key})},
            "value": numeric,
        },
        timeout=30,
    )
    append_device_log(node_id, "command", f"Configuration parameter {parameter_id} updated")
    return {"node_id": node_id, "parameter": parameter_id, "value": numeric, "accepted": True, "queued": False, "result": result}



def thermostat_options(metadata: dict) -> list[dict]:
    states = metadata.get("states") or {}
    if not isinstance(states, dict):
        return []
    options = []
    for key, label in states.items():
        try:
            number = int(key)
        except (TypeError, ValueError):
            continue
        if isinstance(label, str) and label.strip():
            options.append({"value": number, "label": label.strip()[:80]})
    return options[:16]


def thermostat_choice(value: dict | None) -> dict | None:
    if not isinstance(value, dict):
        return None
    metadata = value.get("metadata") or {}
    shown = value.get("value")
    if isinstance(shown, bool) or not isinstance(shown, (int, float)):
        return None
    options = thermostat_options(metadata)
    label = next((item["label"] for item in options if item["value"] == int(shown)), None)
    return {"value": int(shown), "label": label, "options": options}


def configured_temperature_unit(values: list[dict]) -> str | None:
    item = next((value for value in values if value.get("commandClass") == 112 and value.get("property") == 1), None)
    if not isinstance(item, dict) or item.get("value") not in (0, 1):
        return None
    description = str((item.get("metadata") or {}).get("description") or "")
    if "celsius" not in description.lower() or "fahrenheit" not in description.lower():
        return None
    return "°C" if item.get("value") == 0 else "°F"


def convert_temperature(value: float, source: str, target: str) -> float:
    if source == target:
        return float(value)
    if source == "°F" and target == "°C":
        return (float(value) - 32) * 5 / 9
    if source == "°C" and target == "°F":
        return float(value) * 9 / 5 + 32
    return float(value)


def normalize_temperature(reading: dict | None, target_unit: str | None) -> dict | None:
    if not isinstance(reading, dict) or target_unit not in {"°C", "°F"}:
        return reading
    unit = reading.get("unit")
    value = reading.get("value")
    if not isinstance(unit, str) or unit not in {"°C", "°F"} or isinstance(value, bool) or not isinstance(value, (int, float)):
        return reading
    minimum = reading.get("min")
    maximum = reading.get("max")
    if unit == "°C" and target_unit == "°C" and isinstance(minimum, (int, float)) and isinstance(maximum, (int, float)) and not minimum <= value <= maximum:
        converted_min = convert_temperature(minimum, "°F", "°C")
        converted_max = convert_temperature(maximum, "°F", "°C")
        if converted_min <= value <= converted_max:
            minimum, maximum = converted_min, converted_max
    elif unit != target_unit:
        value = convert_temperature(value, unit, target_unit)
        if isinstance(minimum, (int, float)) and not isinstance(minimum, bool):
            minimum = convert_temperature(minimum, unit, target_unit)
        if isinstance(maximum, (int, float)) and not isinstance(maximum, bool):
            maximum = convert_temperature(maximum, unit, target_unit)
        unit = target_unit
    normalized = dict(reading)
    normalized["device_value"] = reading.get("value")
    normalized["device_unit"] = reading.get("unit")
    normalized["value"] = round(float(value), 1)
    normalized["unit"] = unit
    if isinstance(minimum, (int, float)) and not isinstance(minimum, bool):
        normalized["min"] = round(float(minimum), 1)
    if isinstance(maximum, (int, float)) and not isinstance(maximum, bool):
        normalized["max"] = round(float(maximum), 1)
    return normalized


def thermostat_state_from_node(node: dict) -> dict:
    values = [item for item in (node.get("values") or []) if isinstance(item, dict)]

    def find(command_class: int, prop: str, key: object = None) -> dict | None:
        for item in values:
            if item.get("commandClass") != command_class or item.get("property") != prop:
                continue
            if key is not None and item.get("propertyKey") != key:
                continue
            return item
        return None

    setpoints = []
    for item in values:
        if item.get("commandClass") != 67 or item.get("property") != "setpoint":
            continue
        metadata = item.get("metadata") or {}
        shown = item.get("value")
        key = item.get("propertyKey")
        if isinstance(shown, bool) or not isinstance(shown, (int, float)) or isinstance(key, bool) or not isinstance(key, int):
            continue
        label = metadata.get("label") if isinstance(metadata.get("label"), str) else "Setpoint"
        if label.startswith("Setpoint (") and label.endswith(")"):
            label = label[len("Setpoint ("):-1]
        point = {"key": key, "label": label[:80], "value": shown}
        unit = metadata.get("unit")
        if isinstance(unit, str) and unit.strip():
            point["unit"] = unit.strip()[:16]
        for source in ("min", "max"):
            candidate = metadata.get(source)
            if isinstance(candidate, (int, float)) and not isinstance(candidate, bool):
                point[source] = candidate
        setpoints.append(point)

    def sensor(prop: str) -> dict | None:
        item = find(49, prop)
        if not item:
            return None
        shown = item.get("value")
        if isinstance(shown, bool) or not isinstance(shown, (int, float)):
            return None
        unit = (item.get("metadata") or {}).get("unit")
        result = {"value": shown}
        if isinstance(unit, str) and unit.strip():
            result["unit"] = unit.strip()[:16]
        return result

    target_unit = configured_temperature_unit(values)
    return {
        "mode": thermostat_choice(find(64, "mode")),
        "operating_state": thermostat_choice(find(66, "state")),
        "setpoints": [item for item in (normalize_temperature(point, target_unit) for point in setpoints) if item],
        "fan_mode": thermostat_choice(find(68, "mode")),
        "fan_state": thermostat_choice(find(69, "state")),
        "temperature": normalize_temperature(sensor("Air temperature"), target_unit),
        "humidity": sensor("Humidity"),
        "temperature_unit": target_unit,
    }


def switch_state_from_node(node: dict) -> str:
    current = node_value(node, 37, "currentValue")
    target = node_value(node, 37, "targetValue")
    value = current if isinstance(current, bool) else target if isinstance(target, bool) else None
    if value is True:
        return "on"
    if value is False:
        return "off"
    return "unknown"


_switch_notice_at: dict[int, tuple[float, bool]] = {}


def switch_reported_bool(value: object) -> bool | None:
    if isinstance(value, bool):
        return value
    if value in (0, 255):
        return value == 255
    return None


def record_switch_notice(node_id: int, on: bool) -> None:
    recent = _switch_notice_at.get(node_id)
    if recent and recent[1] is bool(on) and time.monotonic() - recent[0] < 8:
        return
    _switch_notice_at[node_id] = (time.monotonic(), bool(on))
    append_device_log(node_id, "notice", "Turned on" if on else "Turned off", "Switch")


def set_zwave_switch(node_id: int, on: bool) -> dict:
    network = zwave_network_state() or {}
    device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
    if device is None:
        raise KeyError(node_id)
    if "Binary Switch" not in (device.get("command_classes") or []):
        raise ValueError("This device does not expose Binary Switch")
    result = zwave_command(
        "node.set_value",
        {
            "nodeId": node_id,
            "valueId": {"commandClass": 37, "endpoint": 0, "property": "targetValue"},
            "value": bool(on),
        },
        timeout=20,
    )
    record_switch_notice(node_id, bool(on))
    return {"node_id": node_id, "on": bool(on), "accepted": True, "result": result}



def set_zwave_thermostat(node_id: int, payload: dict) -> dict:
    network = zwave_network_state() or {}
    device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
    if device is None:
        raise KeyError(node_id)
    state = device.get("thermostat") if device.get("control_type") == "thermostat" else None
    if not isinstance(state, dict):
        raise ValueError("This device does not expose thermostat controls")
    action = str(payload.get("action") or "")
    if action == "mode":
        choice = state.get("mode") or {}
        try:
            value = int(payload.get("value"))
        except (TypeError, ValueError) as error:
            raise ValueError("Thermostat mode must be an integer") from error
        option = next((item for item in choice.get("options") or [] if item.get("value") == value), None)
        if option is None:
            raise ValueError("Unsupported thermostat mode")
        result = zwave_command(
            "node.set_value",
            {"nodeId": node_id, "valueId": {"commandClass": 64, "endpoint": 0, "property": "mode"}, "value": value},
            timeout=20,
        )
        append_device_log(node_id, "notice", f"Mode set to {option.get('label')}", "Thermostat")
        return {"node_id": node_id, "action": action, "value": value, "accepted": True, "result": result}
    if action == "fan_mode":
        choice = state.get("fan_mode") or {}
        try:
            value = int(payload.get("value"))
        except (TypeError, ValueError) as error:
            raise ValueError("Fan mode must be an integer") from error
        option = next((item for item in choice.get("options") or [] if item.get("value") == value), None)
        if option is None:
            raise ValueError("Unsupported fan mode")
        result = zwave_command(
            "node.set_value",
            {"nodeId": node_id, "valueId": {"commandClass": 68, "endpoint": 0, "property": "mode"}, "value": value},
            timeout=20,
        )
        append_device_log(node_id, "notice", f"Fan mode set to {option.get('label')}", "Thermostat")
        return {"node_id": node_id, "action": action, "value": value, "accepted": True, "result": result}
    if action == "setpoint":
        try:
            key = int(payload.get("property_key"))
            raw = payload.get("value")
            if isinstance(raw, bool) or not isinstance(raw, (int, float)):
                raise ValueError
        except (TypeError, ValueError) as error:
            raise ValueError("Setpoint must be a number") from error
        point = next((item for item in state.get("setpoints") or [] if item.get("key") == key), None)
        if point is None:
            raise ValueError("Unsupported thermostat setpoint")
        minimum = point.get("min")
        maximum = point.get("max")
        if isinstance(raw, float) and round(raw, 1) != round(raw, 4):
            raise ValueError("Setpoint must use one decimal place or less")
        value = round(float(raw), 1)
        display_unit = point.get("unit") if point.get("unit") in {"°C", "°F"} else ""
        device_unit = point.get("device_unit") if point.get("device_unit") in {"°C", "°F"} else display_unit
        if isinstance(minimum, (int, float)) and not isinstance(minimum, bool) and value < minimum:
            raise ValueError("Setpoint is below the minimum")
        if isinstance(maximum, (int, float)) and not isinstance(maximum, bool) and value > maximum:
            raise ValueError("Setpoint is above the maximum")
        device_value = round(convert_temperature(value, display_unit, device_unit), 1) if display_unit and device_unit else value
        if float(device_value).is_integer():
            device_value = int(device_value)
        result = zwave_command(
            "node.set_value",
            {
                "nodeId": node_id,
                "valueId": {"commandClass": 67, "endpoint": 0, "property": "setpoint", "propertyKey": key},
                "value": device_value,
            },
            timeout=20,
        )
        shown = int(value) if float(value).is_integer() else value
        append_device_log(node_id, "notice", f"{point.get('label')} setpoint set to {shown}{display_unit}", "Thermostat")
        return {"node_id": node_id, "action": action, "property_key": key, "value": value, "accepted": True, "result": result}
    raise ValueError("Thermostat action must be mode, fan_mode, or setpoint")


def set_zwave_lock(node_id: int, locked: bool) -> dict:
    action = "lock" if locked else "unlock"
    _reported_lock.pop(node_id, None)
    _command_until[node_id] = time.monotonic() + 12
    try:
        result = zwave_command(
            "node.set_value",
            {
                "nodeId": node_id,
                "valueId": {"commandClass": 98, "endpoint": 0, "property": "targetMode"},
                "value": 255 if locked else 0,
            },
            timeout=20,
        )
    except Exception as error:
        append_device_log(node_id, "alert", "上锁失败" if locked else "开锁失败")
        raise
    accepted = bool(result.get("success", result.get("result", True)))
    if not accepted:
        append_device_log(node_id, "alert", "上锁失败" if locked else "开锁失败")
    return {"node_id": node_id, "locked": locked, "accepted": accepted}



def read_socket_value(ws, node_id: int, command_class: int, prop: str, property_key: int | None = None):
    value_id = {"commandClass": command_class, "endpoint": 0, "property": prop}
    if property_key is not None:
        value_id["propertyKey"] = property_key
    message_id = f"station-value-{node_id}-{command_class}-{prop}-{property_key if property_key is not None else 'none'}"
    ws.send(json.dumps({"messageId": message_id, "command": "node.get_value", "nodeId": node_id, "valueId": value_id}))
    while True:
        incoming = json.loads(ws.recv())
        if incoming.get("messageId") != message_id:
            continue
        if not incoming.get("success"):
            return None
        result = incoming.get("result")
        return result.get("value") if isinstance(result, dict) else None


def sensor_page_for(ws, node_id: int, command_classes: set[str]) -> str:
    """Choose a sensor page from interview data, not from received events."""
    try:
        if "Multilevel Sensor" in command_classes:
            sensor_types = read_socket_value(ws, node_id, 49, "supportedSensorTypes")
            if isinstance(sensor_types, list) and any(item in {1, 5} for item in sensor_types):
                return "climate"
        events: dict[int, set[int]] = {}
        if "Notification" in command_classes:
            types = read_socket_value(ws, node_id, 113, "supportedNotificationTypes")
            if isinstance(types, list):
                for type_id in types:
                    if not isinstance(type_id, int):
                        continue
                    supported = read_socket_value(ws, node_id, 113, "supportedNotificationEvents", type_id)
                    if isinstance(supported, list):
                        events[type_id] = {item for item in supported if isinstance(item, int)}
    except Exception:
        return "notification"
    home = events.get(7, set())
    sensing = home & {1, 2, 5, 6, 7, 8, 9, 10}
    if sensing == {10}:
        return "vibration"
    if home & {7, 8}:
        return "motion"
    if home & {5, 6}:
        return "glass"
    if 5 in events:
        return "water"
    return "notification"


def zwave_network_state() -> dict | None:
    ws = None
    try:
        ws = websocket.create_connection(ZWAVE_WS, timeout=4)
        version = json.loads(ws.recv())
        if version.get("type") != "version":
            raise RuntimeError("Unexpected Z-Wave JS server handshake")
        ws.send(
            json.dumps(
                {
                    "messageId": "station-init",
                    "command": "initialize",
                    "schemaVersion": version["maxSchemaVersion"],
                }
            )
        )
        while True:
            message = json.loads(ws.recv())
            if (
                message.get("type") == "result"
                and message.get("messageId") == "station-init"
            ):
                if not message.get("success"):
                    raise RuntimeError("Z-Wave JS schema initialization failed")
                break
        ws.send(
            json.dumps(
                {
                    "messageId": "station-state",
                    "command": "start_listening",
                }
            )
        )
        while True:
            message = json.loads(ws.recv())
            if (
                message.get("type") == "result"
                and message.get("messageId") == "station-state"
            ):
                if not message.get("success"):
                    raise RuntimeError("Z-Wave JS state request failed")
                state = message["result"]["state"]
                break
        nodes = [node for node in state.get("nodes", []) if node.get("nodeId") != 1]
        security_configured = security_configuration()

        devices: list[dict] = []
        for node in nodes:
            endpoint = (node.get("endpoints") or [{}])[0]
            device_class = endpoint.get("deviceClass") or {}
            generic = (device_class.get("generic") or {}).get("label") or "Unknown device"
            specific = (device_class.get("specific") or {}).get("label") or ""
            command_classes = {
                item.get("name", "")
                for item in endpoint.get("commandClasses") or []
                if item.get("name")
            }
            node_id = int(node.get("nodeId", 0))
            node_status = int(node.get("status", 0))
            online = node_status in {2, 4}
            long_range = node_id > 255
            secure = (
                long_range
                or "Security 2" in command_classes
                or "Security S0" in command_classes
            )
            security_missing = secure and (
                not security_configured["long_range"]
                if long_range
                else not security_configured["s0"] and not security_configured["s2"]
            )
            ready = bool(node.get("ready"))
            status_label = {
                1: "Asleep",
                2: "Awake",
                3: "No response",
                4: "Responding",
            }.get(node_status, "Unknown")
            if ready and online:
                status_label = "Ready"
            if generic == "Binary Switch":
                control_type, icon, capabilities = (
                    "switch",
                    "☼",
                    ["Switch state", "Power control", "Network availability"],
                )
            elif generic == "Thermostat":
                control_type, icon, capabilities = (
                    "thermostat",
                    "≈",
                    ["Climate", "Target temperature", "Network availability"],
                )
            elif generic == "Entry Control":
                control_type, icon, capabilities = (
                    "lock",
                    "⌂",
                    ["Access control", "Lock state", "Network availability"],
                )
            elif generic in {
                "Binary Sensor",
                "Multilevel Sensor",
                "Notification Sensor",
            }:
                control_type, icon, capabilities = (
                    "sensor",
                    "⌁",
                    [generic, "Sensor reading", "Network availability"],
                )
            else:
                control_type, icon, capabilities = (
                    "unknown",
                    "Z",
                    ["Paired node", "Network availability"],
                )
            lock_state = None
            door_status = None
            bolt_status = None
            battery = node_value(node, 128, "level")
            if control_type == "lock":
                lock_state = apply_reported_lock(node_id, lock_state_from_mode(node_value(node, 98, "currentMode")))
                door_status = node_value(node, 98, "doorStatus")
                bolt_status = node_value(node, 98, "boltStatus")
            switch_state = switch_state_from_node(node) if control_type == "switch" else None
            thermostat = thermostat_state_from_node(node) if control_type == "thermostat" else None
            control_available = (
                online
                and ready
                and not security_missing
                and (
                    (control_type == "lock" and "Door Lock" in command_classes)
                    or (control_type == "switch" and "Binary Switch" in command_classes)
                    or (control_type == "thermostat" and "Thermostat Mode" in command_classes)
                )
            )
            display_name = str(node.get("name") or "").strip()
            area = device_area(f"zwave-node-{node_id}", str(node.get("location") or "").strip())
            if not online:
                access_note = (
                    "Node is not responding. Wake the device or check power and range. "
                    "The original network key is also unavailable for its secure controls."
                    if security_missing
                    else "Node is not responding. Wake the device or check power and range."
                )
            else:
                access_note = (
                    "Responds to Z-Wave probes. Functional controls require the original S2 network key."
                    if security_missing
                    else (
                    "Lock controls are available."
                    if control_available
                    else (
                    "Node is responding. No application controls were reported yet."
                    if not (endpoint.get("commandClasses") or [])
                    else "Node is ready."
                    )
                    )
                )
            label = f"Z-Wave {control_type} · Node {node_id:03d}" if control_type != "unknown" else f"Z-Wave node {node_id:03d}"
            devices.append(
                {
                    "id": f"zwave-node-{node_id}",
                    "kind": "zwave",
                    "name": display_name or label,
                    "area": area,
                    "protocol": "Z-Wave",
                    "transport": "Long Range" if long_range else "Z-Wave Plus",
                    "state": status_label.lower().replace(" ", "_"),
                    "status_label": status_label,
                    "online": online,
                    "ready": ready,
                    "node_id": node_id,
                    "device_class": " / ".join(item for item in (generic, specific) if item),
                    "control_type": control_type,
                    "icon": icon,
                    "secure": secure,
                    "security_missing": security_missing,
                    "control_available": control_available,
                    "switch_state": switch_state,
                    "thermostat": thermostat,
                    "lock_state": lock_state,
                    "door_status": door_status if isinstance(door_status, str) else None,
                    "bolt_status": bolt_status if isinstance(bolt_status, str) else None,
                    "battery": battery if isinstance(battery, int) else None,
                    "access_note": access_note,
                    "command_classes": sorted(command_classes),
                    "capabilities": capabilities,
                    "sensor_page": sensor_page_for(ws, node_id, command_classes) if control_type == "sensor" else None,
                    "features": device_features(node, command_classes),
                    "log": read_device_log(node_id)[-8:] if control_type == "sensor" else [],
                    "statistics": {
                        "commands_tx": numeric_stat(node.get("statistics") or {}, "commandsTX"),
                        "commands_rx": numeric_stat(node.get("statistics") or {}, "commandsRX"),
                        "timeouts": numeric_stat(node.get("statistics") or {}, "timeoutResponse"),
                        "rssi": numeric_stat(node.get("statistics") or {}, "rssi"),
                        "last_seen": (node.get("statistics") or {}).get("lastSeen")
                        if isinstance((node.get("statistics") or {}).get("lastSeen"), str)
                        else None,
                    },
                }
            )
        return {
            "server_ready": bool(state.get("driver", {}).get("ready")),
            "all_nodes_ready": bool(state.get("driver", {}).get("allNodesReady")),
            "paired_nodes": len(nodes),
            "ready_nodes": sum(bool(node.get("ready")) for node in nodes),
            "controller": "Silicon Labs 700/800 Series",
            "version": version.get("serverVersion"),
            "security_configured": security_configured,
            "devices": devices,
        }
    except Exception:
        return None
    finally:
        if ws is not None:
            ws.close()


_CAMERA_PROFILE_RE = re.compile(
    r"^(?P<name>.*?)(?:\s+|[_-])PROFILE(?:[_ -]?)(?P<number>\d+)$",
    re.IGNORECASE,
)
_SAFE_CAMERA_ATTRIBUTES = (
    "friendly_name",
    "brand",
    "model",
    "motion_detection_enabled",
    "video_codec",
    "frontend_stream_type",
    "width",
    "height",
    "resolution",
)


def _camera_profile(state: dict) -> tuple[str, str, int | None]:
    entity_id = str(state.get("entity_id") or "camera.camera")
    attributes = state.get("attributes") if isinstance(state.get("attributes"), dict) else {}
    friendly = str(attributes.get("friendly_name") or entity_id).strip()
    match = _CAMERA_PROFILE_RE.match(friendly)
    if match:
        number = int(match.group("number"))
        name = match.group("name").strip(" _-") or entity_id
        return name, f"PROFILE_{number}", number
    return friendly, str(attributes.get("profile") or "Default").strip() or "Default", None


def _safe_camera_attributes(state: dict) -> dict:
    attributes = state.get("attributes") if isinstance(state.get("attributes"), dict) else {}
    safe = {}
    for key in _SAFE_CAMERA_ATTRIBUTES:
        value = attributes.get(key)
        if isinstance(value, (str, int, float, bool)):
            safe[key] = value
    return safe


def _camera_online(state: dict) -> bool:
    return str(state.get("state") or "").strip().lower() not in {"", "off", "unknown", "unavailable"}


def _camera_resolution(attributes: dict) -> str | None:
    raw_resolution = attributes.get("resolution")
    if isinstance(raw_resolution, str) and raw_resolution.strip():
        return raw_resolution.strip()[:32]
    width, height = attributes.get("width"), attributes.get("height")
    if isinstance(width, (int, float)) and isinstance(height, (int, float)) and width > 0 and height > 0:
        return f"{int(width)}x{int(height)}"
    return None


def _camera_groups(states: list[dict]) -> dict[str, list[dict]]:
    groups: dict[str, list[dict]] = {}
    for state in states:
        if not isinstance(state, dict):
            continue
        entity_id = str(state.get("entity_id") or "")
        if not entity_id.startswith("camera."):
            continue
        name, _profile, number = _camera_profile(state)
        # ONVIF exposes one entity per media profile. Non-profile HA cameras
        # remain usable as one camera per entity instead of disappearing.
        key = f"profile:{name.casefold()}" if number is not None else f"entity:{entity_id}"
        groups.setdefault(key, []).append(state)
    return groups


def _camera_record(camera_states: list[dict]) -> dict:
    def sort_key(state: dict) -> tuple[bool, bool, int, str]:
        _name, _profile, number = _camera_profile(state)
        # ONVIF can leave an older duplicate entity restored as unavailable
        # after an address change. Prefer a live profile before profile order.
        online = _camera_online(state)
        return (not online, number is None, number if number is not None else 0, str(state.get("entity_id") or ""))

    ordered = sorted(camera_states, key=sort_key)
    primary = ordered[0]
    primary_entity_id = str(primary["entity_id"])
    name, profile, profile_number = _camera_profile(primary)
    attributes = primary.get("attributes") if isinstance(primary.get("attributes"), dict) else {}
    protocol = "ONVIF" if profile_number is not None else "HA camera"
    transport = str(attributes.get("transport") or "RTSP/H.264").strip()[:32] or "RTSP/H.264"
    camera_id = f"ha-camera:{primary_entity_id}"
    return {
        "id": camera_id,
        "kind": "camera",
        "name": name,
        "area": device_area(camera_id, "Unassigned"),
        "protocol": protocol,
        "transport": transport,
        "primary_entity_id": primary_entity_id,
        "entity_ids": [str(item["entity_id"]) for item in ordered],
        "profile": profile,
        "resolution": _camera_resolution(attributes),
        "state": primary.get("state", "unknown"),
        "online": _camera_online(primary),
        "capabilities": ["Live view", "Snapshot", "ONVIF profile" if profile_number is not None else "HA camera"],
        "snapshot_url": f"/api/station/camera/{urllib.parse.quote(primary_entity_id, safe='')}/snapshot",
        "control_panel_url": f"/api/station/camera/{urllib.parse.quote(primary_entity_id, safe='')}",
    }


def discover_cameras(states: list[dict]) -> list[dict]:
    return [_camera_record(group) for _key, group in sorted(_camera_groups(states).items())]


def station_zwave_view(live: bool = False) -> tuple[dict, list[dict]]:
    """Page loads read the last stored device cards. A device report refreshes them."""
    if not live:
        try:
            devices, header = station_store.read_device_cards()
        except OSError:
            devices, header = [], {}
        if devices:
            return header, devices
    network = zwave_network_state()
    devices = (network or {}).get("devices", [])
    header = {
        "server_ready": bool(network and network.get("server_ready")),
        "controller": (network or {}).get("controller"),
        "version": (network or {}).get("version"),
        "paired_nodes": (network or {}).get("paired_nodes", len(devices)),
        "ready_nodes": (network or {}).get("ready_nodes", 0),
        "all_nodes_ready": (network or {}).get("all_nodes_ready", False),
        "security_configured": (network or {}).get("security_configured", {}),
    }
    if network:
        try:
            station_store.save_device_cards(devices, header)
        except OSError as error:
            print(f"device state save failed: {error}")
    return header, devices


_SUMMARY_DEVICE_FIELDS = (
    "id", "kind", "name", "area", "protocol", "transport", "state", "status_label",
    "online", "ready", "node_id", "device_class", "control_type", "icon", "secure",
    "security_missing", "control_available", "switch_state", "lock_state",
    "door_status", "bolt_status", "battery", "sensor_page", "access_note",
    "primary_entity_id", "snapshot_url", "profile",
)
_SUMMARY_SKIP_FEATURES = {"Configuration", "Identity", "Version", "Firmware update", "User codes", "User credentials"}


def summary_device(device: dict) -> dict:
    """List payload: current state only. Configuration stays on the device endpoint."""
    if device.get("kind") != "zwave":
        return device
    compact = {key: device.get(key) for key in _SUMMARY_DEVICE_FIELDS if key in device or key in ("id", "node_id")}
    thermostat = device.get("thermostat")
    if isinstance(thermostat, dict):
        mode = thermostat.get("mode") if isinstance(thermostat.get("mode"), dict) else {}
        operating = thermostat.get("operating_state") if isinstance(thermostat.get("operating_state"), dict) else {}
        compact["thermostat"] = {
            "mode": {"value": mode.get("value"), "label": mode.get("label")},
            "operating_state": {"value": operating.get("value"), "label": operating.get("label")},
            "temperature": thermostat.get("temperature"),
            "humidity": thermostat.get("humidity"),
        }
    else:
        compact["thermostat"] = None
    readings = []
    for feature in device.get("features") or []:
        if not isinstance(feature, dict) or feature.get("title") in _SUMMARY_SKIP_FEATURES:
            continue
        for reading in feature.get("readings") or []:
            if not isinstance(reading, dict):
                continue
            readings.append({
                "label": reading.get("label") or feature.get("title"),
                "value": reading.get("value"),
                "state": reading.get("state"),
                "unit": reading.get("unit"),
            })
    compact["readings"] = readings
    log = [item for item in (device.get("log") or []) if isinstance(item, dict)]
    compact["log"] = log[-5:]
    statistics = device.get("statistics") if isinstance(device.get("statistics"), dict) else {}
    last_seen = statistics.get("last_seen")
    if isinstance(last_seen, str) and last_seen.strip():
        compact["last_seen"] = last_seen.strip()
    return compact


def summary(live: bool = False) -> dict:
    states: list[dict] = []
    config: dict = {}
    ha_status = "not_configured"
    if HA.available:
        try:
            states = HA.states()
            config = HA.config()
            ha_status = "connected"
        except Exception:
            states = []
            config = {}
            ha_status = "offline"
    cameras = discover_cameras(states)
    onvif_online = sum(1 for camera in cameras if camera["online"])
    if ha_status != "connected":
        onvif_status = "offline" if ha_status == "offline" else "waiting"
    elif not cameras:
        onvif_status = "waiting"
    else:
        onvif_status = "connected" if onvif_online == len(cameras) else "degraded"
    matter_up = tcp_health(MATTER_HOST, MATTER_PORT)
    zwave_ui_up = http_health("http://127.0.0.1:8091")
    zwave_network, zwave_devices = station_zwave_view(live)
    zwave_up = bool(zwave_network and zwave_network.get("server_ready"))
    devices = [summary_device(device) for device in (*cameras, *zwave_devices)]
    online = sum(1 for device in devices if device["online"])
    adapter_paths = []
    onboard = Path("/dev/ttyS1")
    if onboard.exists():
        adapter_paths.append(str(onboard))
    adapter_paths.extend(
        str(path)
        for pattern in ("ttyACM*", "ttyUSB*")
        for path in Path("/dev").glob(pattern)
    )
    return {
        "station": {
            "name": "Xthings Station POC",
            "host": socket.gethostname(),
            "timezone": config.get("time_zone", "Asia/Shanghai"),
            "version": config.get("version"),
            "uptime_seconds": int(time.monotonic() - STARTED_AT),
        },
        "connectors": {
            "home_assistant": {
                "status": ha_status,
                "url": "http://127.0.0.1:8123",
                "version": config.get("version"),
            },
            "onvif": {
                "status": onvif_status,
                "online": onvif_online,
                "total": len(cameras),
            },
            "matter_js": {
                "status": "ready" if matter_up else "offline",
                "controller": "Matter.js 0.18.1",
                "websocket": "127.0.0.1:5580",
                "paired_nodes": 0,
            },
            "zwave_js": {
                "status": "connected" if zwave_up else "ready" if zwave_ui_up else "offline",
                "ui_status": "ready" if zwave_ui_up else "starting",
                "websocket": f"127.0.0.1:{ZWAVE_PORT}",
                "adapter": adapter_paths[0] if adapter_paths else None,
                "adapter_available": bool(adapter_paths),
                "controller": (zwave_network or {}).get("controller"),
                "server_version": (zwave_network or {}).get("version"),
                "paired_nodes": (zwave_network or {}).get("paired_nodes", 0),
                "ready_nodes": (zwave_network or {}).get("ready_nodes", 0),
                "all_nodes_ready": (zwave_network or {}).get("all_nodes_ready", False),
                "security_configured": (zwave_network or {}).get("security_configured", {}),
                "inclusion": zwave_inclusion_state(),
            },
        },
        "devices": devices,
        "areas": read_area_store()["areas"],
        "default_area": read_area_store()["default"],
        "counts": {
            "devices": len(devices),
            "online": online,
            "areas": len({device["area"] for device in devices}),
        },
        "activity_events": activity_events(devices),
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }


def _adapter_paths() -> list[str]:
    adapter_paths = []
    onboard = Path("/dev/ttyS1")
    if onboard.exists():
        adapter_paths.append(str(onboard))
    adapter_paths.extend(
        str(path)
        for pattern in ("ttyACM*", "ttyUSB*")
        for path in Path("/dev").glob(pattern)
    )
    return adapter_paths


def _ha_view() -> tuple[str, dict, list[dict]]:
    states: list[dict] = []
    config: dict = {}
    ha_status = "not_configured"
    if HA.available:
        try:
            states = HA.states()
            config = HA.config()
            ha_status = "connected"
        except Exception:
            states = []
            config = {}
            ha_status = "offline"
    return ha_status, config, discover_cameras(states)


def _connectors(ha_status: str, config: dict, cameras: list[dict], zwave_network: dict | None) -> tuple[dict, dict]:
    onvif_online = sum(1 for camera in cameras if camera.get("online"))
    if ha_status != "connected":
        onvif_status = "offline" if ha_status == "offline" else "waiting"
    elif not cameras:
        onvif_status = "waiting"
    else:
        onvif_status = "connected" if onvif_online == len(cameras) else "degraded"
    matter_up = tcp_health(MATTER_HOST, MATTER_PORT)
    zwave_ui_up = http_health("http://127.0.0.1:8091")
    zwave_up = bool(zwave_network and zwave_network.get("server_ready"))
    adapter_paths = _adapter_paths()
    station = {
        "name": "Xthings Station POC",
        "host": socket.gethostname(),
        "timezone": config.get("time_zone", "Asia/Shanghai"),
        "version": config.get("version"),
        "uptime_seconds": int(time.monotonic() - STARTED_AT),
    }
    connectors = {
        "home_assistant": {
            "status": ha_status,
            "url": "http://127.0.0.1:8123",
            "version": config.get("version"),
        },
        "onvif": {
            "status": onvif_status,
            "online": onvif_online,
            "total": len(cameras),
        },
        "matter_js": {
            "status": "ready" if matter_up else "offline",
            "controller": "Matter.js 0.18.1",
            "websocket": "127.0.0.1:5580",
            "paired_nodes": 0,
        },
        "zwave_js": {
            "status": "connected" if zwave_up else "ready" if zwave_ui_up else "offline",
            "ui_status": "ready" if zwave_ui_up else "starting",
            "websocket": f"127.0.0.1:{ZWAVE_PORT}",
            "adapter": adapter_paths[0] if adapter_paths else None,
            "adapter_available": bool(adapter_paths),
            "controller": (zwave_network or {}).get("controller"),
            "server_version": (zwave_network or {}).get("version"),
            "paired_nodes": (zwave_network or {}).get("paired_nodes", 0),
            "ready_nodes": (zwave_network or {}).get("ready_nodes", 0),
            "all_nodes_ready": (zwave_network or {}).get("all_nodes_ready", False),
            "security_configured": (zwave_network or {}).get("security_configured", {}),
            "inclusion": zwave_inclusion_state(),
        },
    }
    return station, connectors


def _catalog(include_cameras: bool) -> dict:
    cameras: list[dict] = []
    ha_status, config = "not_configured", {}
    if include_cameras:
        ha_status, config, cameras = _ha_view()
    zwave_network, zwave_devices = station_zwave_view(False)
    devices = [summary_device(device) for device in (*cameras, *zwave_devices)]
    areas = read_area_store()
    return {
        "devices": devices,
        "areas": areas["areas"],
        "default_area": areas["default"],
        "counts": {
            "devices": len(devices),
            "online": sum(1 for device in devices if device.get("online")),
            "areas": len({device.get("area") for device in devices}),
        },
        "cameras": cameras,
        "zwave_network": zwave_network,
        "ha_status": ha_status,
        "config": config,
    }


def home_page() -> dict:
    catalog = _catalog(include_cameras=True)
    station, connectors = _connectors(catalog["ha_status"], catalog["config"], catalog["cameras"], catalog["zwave_network"])
    return {
        "station": station,
        "connectors": connectors,
        "devices": catalog["devices"],
        "counts": catalog["counts"],
    }


def devices_page() -> dict:
    catalog = _catalog(include_cameras=True)
    _station, connectors = _connectors(catalog["ha_status"], catalog["config"], catalog["cameras"], catalog["zwave_network"])
    return {
        "devices": catalog["devices"],
        "areas": catalog["areas"],
        "default_area": catalog["default_area"],
        "counts": catalog["counts"],
        "connectors": connectors,
    }


def activity_page(since: str = "", until: str = "") -> dict:
    _header, devices = station_zwave_view(False)
    try:
        vlm_events = list(station_store.recent_vlm_events())
    except OSError:
        vlm_events = []
    try:
        seen = {item.get("id") for item in vlm_events if isinstance(item, dict)}
        for item in frigate_bridge.person_activity():
            if item.get("id") not in seen:
                vlm_events.append(item)
                seen.add(item.get("id"))
    except Exception:
        pass
    try:
        today_hours = station_store.event_hour_counts(since, until) if since and until else {}
    except OSError:
        today_hours = {}
    return {
        "activity_events": activity_events([summary_device(device) for device in devices]),
        "vlm_events": vlm_events,
        "today_hours": today_hours,
    }


def record_vlm_activity(payload: dict) -> dict:
    camera = str(payload.get("camera") or "").strip()[:80]
    entity_id = str(payload.get("entity_id") or "").strip()[:120]
    behavior = " ".join(str(payload.get("behavior") or "").split())[:500]
    risk_reason = " ".join(str(payload.get("risk_reason") or "").split())[:500]
    risk_level = payload.get("risk_level")
    if risk_level not in ("none", "low", "high"):
        raise ValueError("risk_level must be none, low, or high")
    try:
        people = int(payload.get("people"))
    except (TypeError, ValueError) as error:
        raise ValueError("people must be an integer") from error
    if people < 0 or people > 99:
        raise ValueError("people must be between 0 and 99")
    snapshot_name = str(payload.get("snapshot_file") or "")
    if snapshot_name and (snapshot_name != Path(snapshot_name).name or not snapshot_name.endswith(".jpg")):
        raise ValueError("snapshot_file must be a JPEG file name")
    if not camera or not behavior:
        raise ValueError("camera and behavior are required")
    recorded = station_store.append_vlm_event(
        camera, entity_id, behavior, people, risk_level, risk_reason, snapshot_name
    )
    LIVE.broadcast({"type": "update", "vlm_events": [recorded]})
    return recorded


def cameras_page() -> dict:
    ha_status, config, cameras = _ha_view()
    _station, connectors = _connectors(ha_status, config, cameras, None)
    return {"cameras": cameras, "connectors": {"onvif": connectors["onvif"], "home_assistant": connectors["home_assistant"]}}


def connectors_page() -> dict:
    ha_status, config, cameras = _ha_view()
    zwave_network, _devices = station_zwave_view(False)
    station, connectors = _connectors(ha_status, config, cameras, zwave_network)
    return {"station": station, "connectors": connectors}


def camera_detail(entity_id: str) -> dict:
    states = HA.states()
    state = next((item for item in states if item.get("entity_id") == entity_id), None)
    camera = next(
        (item for item in discover_cameras(states) if entity_id in item.get("entity_ids", [])),
        None,
    )
    if state is None or camera is None:
        raise KeyError(entity_id)
    encoded_entity = urllib.parse.quote(entity_id, safe="")
    detail = {
        **camera,
        "entity_id": entity_id,
        "state": state.get("state", "unknown"),
        "online": _camera_online(state),
        "resolution": _camera_resolution(
            state.get("attributes") if isinstance(state.get("attributes"), dict) else {}
        ),
        "attributes": _safe_camera_attributes(state),
        "capabilities": [*camera.get("capabilities", []), "RTSP/H.264"],
        "snapshot_url": f"/api/station/camera/{encoded_entity}/snapshot",
        "hls_api_url": f"/api/station/camera/{encoded_entity}/hls",
        "ha_entities": [
            item.get("entity_id")
            for item in states
            if item.get("entity_id") in camera.get("entity_ids", [])
        ],
    }
    detail["control_panel_url"] = f"/api/station/camera/{encoded_entity}"
    return detail



_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
_LIVE_NOTICE = threading.Event()


def live_event_matters(event: dict, args: dict) -> bool:
    """State and device reports should refresh open pages. Statistics should not."""
    name = event.get("event")
    if name in {"statistics updated", "metadata updated"}:
        return False
    if name in {"value updated", "value added"}:
        prop = args.get("property")
        if isinstance(prop, str) and "statistic" in prop.lower():
            return False
    return True


_LIVE_GUARD = threading.Lock()
_LIVE_NODES: set[int] = set()
_LIVE_ACTIVITY: list[dict] = []
_LAST_DEVICE_STATE: dict[int, str] = {}
_LIVE_STATE_FIELDS = (
    "id", "node_id", "name", "area", "online", "ready", "state", "status_label",
    "lock_state", "door_status", "bolt_status", "switch_state", "battery",
    "thermostat", "sensor_page", "control_type", "control_available",
)
_LIVE_SKIP_FEATURES = {"Configuration", "Identity", "Version", "Firmware update", "User codes", "User credentials"}


def queue_live_activity(entry: dict) -> None:
    with _LIVE_GUARD:
        _LIVE_ACTIVITY.append(entry)
    _LIVE_NOTICE.set()


def schedule_live_snapshot(node_id: int | None = None) -> None:
    if isinstance(node_id, int):
        with _LIVE_GUARD:
            _LIVE_NODES.add(node_id)
    _LIVE_NOTICE.set()


def _compact_device(device: dict) -> dict:
    compact = {key: device.get(key) for key in _LIVE_STATE_FIELDS}
    readings = []
    for feature in device.get("features") or []:
        if not isinstance(feature, dict) or feature.get("title") in _LIVE_SKIP_FEATURES:
            continue
        for reading in feature.get("readings") or []:
            if not isinstance(reading, dict):
                continue
            readings.append({
                "feature": feature.get("id"),
                "label": reading.get("label"),
                "value": reading.get("value"),
                "state": reading.get("state"),
                "unit": reading.get("unit"),
                "property_key": reading.get("property_key"),
            })
    compact["readings"] = readings
    return compact


def _present_activity(entry: dict, devices: list[dict]) -> dict:
    device = next((item for item in devices if item.get("node_id") == entry.get("node_id")), {})
    node_id = entry.get("node_id")
    return {
        "time": entry.get("time"),
        "node_id": node_id,
        "device_id": device.get("id") or f"zwave-node-{node_id}",
        "device_name": device.get("name") or f"Node {node_id}",
        "area": device.get("area") or "",
        "control_type": device.get("control_type") or "",
        "kind": entry.get("kind"),
        "message": entry.get("message"),
        "operation_method": entry.get("operation_method") or "",
        "user_name": entry.get("user_name") or "",
        "id": entry.get("id"),
        "reviewed": bool(entry.get("reviewed")),
    }


def _ws_frame(opcode: int, payload: bytes) -> bytes:
    length = len(payload)
    header = bytearray([0x80 | (opcode & 0x0F)])
    if length < 126:
        header.append(length)
    elif length < 65536:
        header.append(126)
        header.extend(struct.pack("!H", length))
    else:
        header.append(127)
        header.extend(struct.pack("!Q", length))
    return bytes(header) + payload


def _read_exact(reader, size: int) -> bytes:
    chunks = bytearray()
    while len(chunks) < size:
        part = reader.read(size - len(chunks))
        if not part:
            raise ConnectionError("WebSocket closed")
        chunks.extend(part)
    return bytes(chunks)


def _read_ws_frame(reader):
    first, second = _read_exact(reader, 2)
    opcode = first & 0x0F
    masked = bool(second & 0x80)
    length = second & 0x7F
    if length == 126:
        length = struct.unpack("!H", _read_exact(reader, 2))[0]
    elif length == 127:
        length = struct.unpack("!Q", _read_exact(reader, 8))[0]
    if length > 1_048_576:
        raise ConnectionError("WebSocket frame is too large")
    mask = _read_exact(reader, 4) if masked else b""
    payload = _read_exact(reader, length) if length else b""
    if mask:
        payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))
    return opcode, payload


class _SocketReader:
    def __init__(self, sock) -> None:
        self.sock = sock

    def read(self, size: int) -> bytes:
        try:
            return self.sock.recv(size)
        except socket.timeout as error:
            raise TimeoutError from error


class LiveClient:
    def __init__(self, sock) -> None:
        self.sock = sock
        self.lock = threading.Lock()
        self.open = True
        self.ready = False

    def send_text(self, text: str, initial: bool = False) -> None:
        self._send(_ws_frame(0x1, text.encode()), initial)

    def send_control(self, opcode: int, payload: bytes = b"") -> None:
        self._send(_ws_frame(opcode, payload), initial=True)

    def _send(self, frame: bytes, initial: bool) -> None:
        with self.lock:
            if not self.open or (not initial and not self.ready):
                return
            self.sock.sendall(frame)
            if initial:
                self.ready = True

    def mark_closed(self) -> None:
        with self.lock:
            self.open = False
            self.ready = False


class LiveHub:
    def __init__(self) -> None:
        self.clients: set[LiveClient] = set()
        self.lock = threading.Lock()

    def add(self, client: LiveClient) -> None:
        with self.lock:
            self.clients.add(client)

    def discard(self, client: LiveClient) -> None:
        with self.lock:
            self.clients.discard(client)

    def broadcast(self, payload: dict) -> None:
        text = json.dumps(payload, ensure_ascii=False)
        with self.lock:
            clients = list(self.clients)
        for client in clients:
            try:
                client.send_text(text)
            except OSError:
                client.mark_closed()
                self.discard(client)


LIVE = LiveHub()


def live_snapshot_loop() -> None:
    while True:
        _LIVE_NOTICE.wait()
        time.sleep(0.35)
        _LIVE_NOTICE.clear()
        with _LIVE_GUARD:
            nodes = set(_LIVE_NODES)
            _LIVE_NODES.clear()
            activity = list(_LIVE_ACTIVITY)
            _LIVE_ACTIVITY.clear()
        devices: list[dict] = []
        if nodes:
            try:
                payload = summary(live=True)
            except Exception as error:
                print(f"live device update failed: {error}")
                payload = None
            if payload is not None:
                devices = [item for item in payload.get("devices", []) if item.get("kind") == "zwave"]
        with _LIVE_GUARD:
            activity.extend(_LIVE_ACTIVITY)
            _LIVE_ACTIVITY.clear()
        if activity and not devices:
            try:
                stored, _header = station_store.read_device_cards()
            except OSError:
                stored = []
            devices = stored
        changed = []
        for node_id in nodes:
            device = next((item for item in devices if item.get("node_id") == node_id), None)
            if not device:
                continue
            compact = _compact_device(device)
            learning = read_fingerprint_learn_status(node_id)
            if learning:
                compact["fingerprint_learning"] = learning
            encoded = json.dumps(compact, ensure_ascii=False, sort_keys=True, default=str)
            if _LAST_DEVICE_STATE.get(node_id) == encoded and not any(item.get("node_id") == node_id for item in activity):
                continue
            _LAST_DEVICE_STATE[node_id] = encoded
            changed.append(compact)
        presented = [_present_activity(item, devices) for item in activity]
        if not changed and not presented:
            continue
        with LIVE.lock:
            if not LIVE.clients:
                continue
        LIVE.broadcast({"type": "update", "devices": changed, "activity": presented})



def matter_command(command: str, args: dict | None = None, timeout: int = 20):
    """Send one Matter controller command. Arguments are never logged."""
    ws = websocket.create_connection(f"ws://{MATTER_HOST}:{MATTER_PORT}/ws", timeout=8)
    try:
        ws.settimeout(timeout)
        ws.send(json.dumps({"message_id": "station", "command": command, "args": args or {}}))
        while True:
            message = json.loads(ws.recv())
            if not isinstance(message, dict) or message.get("message_id") != "station":
                continue
            if message.get("error_code"):
                raise RuntimeError(str(message.get("details") or message["error_code"]))
            return message.get("result")
    finally:
        ws.close()


def normalize_matter_code(raw: object) -> str:
    text = str(raw or "").strip()
    if text.upper().startswith("MT:"):
        payload = "".join(text.split())
        if len(payload) < 10:
            raise ValueError("Paste the complete Matter QR payload, starting with MT:")
        return payload
    digits = re.sub(r"[\s-]", "", text)
    if not re.fullmatch(r"\d{11}|\d{21}", digits):
        raise ValueError("Enter an 11-digit setup code, a 21-digit code, or a Matter QR payload")
    return digits


def matter_status() -> dict:
    info = matter_command("server_info", timeout=12)
    if not isinstance(info, dict):
        raise RuntimeError("Matter controller returned no status")
    bluetooth = bool(info.get("bluetooth_enabled"))
    thread = bool(info.get("thread_credentials_set"))
    return {
        "ready": bluetooth and thread,
        "bluetooth_enabled": bluetooth,
        "thread_credentials_set": thread,
        "wifi_credentials_set": bool(info.get("wifi_credentials_set")),
    }


_MATTER_GUARD = threading.Lock()
_MATTER_PHASE = "idle"
_MATTER_WIFI_READY = threading.Event()
_MATTER_WIFI = None


def matter_commission_status() -> dict:
    with _MATTER_GUARD:
        return {"phase": _MATTER_PHASE}


def matter_begin_wifi_prompt() -> dict:
    """Block until the add-device page supplies Wi-Fi credentials for this attempt."""
    global _MATTER_PHASE, _MATTER_WIFI
    with _MATTER_GUARD:
        if _MATTER_PHASE != "commissioning":
            raise RuntimeError("No Matter device is being added")
        _MATTER_WIFI = None
        _MATTER_PHASE = "needs_wifi"
        _MATTER_WIFI_READY.clear()
    if not _MATTER_WIFI_READY.wait(180):
        with _MATTER_GUARD:
            if _MATTER_PHASE == "needs_wifi":
                _MATTER_PHASE = "commissioning"
        raise RuntimeError("Wi-Fi credentials were not entered in time")
    with _MATTER_GUARD:
        provided = _MATTER_WIFI
        if _MATTER_PHASE == "needs_wifi":
            _MATTER_PHASE = "commissioning"
    if not isinstance(provided, dict):
        raise RuntimeError("Wi-Fi setup was cancelled")
    return provided


def matter_submit_wifi(payload: dict) -> dict:
    global _MATTER_WIFI
    with _MATTER_GUARD:
        if _MATTER_PHASE != "needs_wifi":
            raise ValueError("The device is not asking for Wi-Fi")
        if payload.get("cancel"):
            _MATTER_WIFI = None
        else:
            ssid = str(payload.get("ssid") or "").strip()
            password = payload.get("password")
            if not ssid or len(ssid.encode()) > 32:
                raise ValueError("Enter the Wi-Fi name")
            if not isinstance(password, str) or len(password) > 63:
                raise ValueError("Enter the Wi-Fi password")
            _MATTER_WIFI = {"ssid": ssid, "credentials": password}
        _MATTER_WIFI_READY.set()
    return {"accepted": True}


def matter_commission(payload: dict) -> dict:
    global _MATTER_PHASE
    code = normalize_matter_code(payload.get("code"))
    with _MATTER_GUARD:
        if _MATTER_PHASE != "idle":
            raise RuntimeError("Another Matter device is already being added")
        _MATTER_PHASE = "commissioning"
        _MATTER_WIFI_READY.clear()
    try:
        try:
            matter_command("remove_wifi_credentials", {}, timeout=10)
        except Exception:
            pass
        result = matter_command("commission_with_code", {"code": code}, timeout=360)
    finally:
        with _MATTER_GUARD:
            _MATTER_PHASE = "idle"
            _MATTER_WIFI_READY.set()
    node = result if isinstance(result, dict) else {}
    return {
        "status": "completed",
        "node_id": node.get("node_id"),
        "available": node.get("available"),
    }


class Handler(SimpleHTTPRequestHandler):
    server_version = "XthingsStation/0.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(UI_DIR), **kwargs)

    def translate_path(self, path: str) -> str:
        clean = urllib.parse.urlsplit(path).path
        pages = {
            "/": UI_DIR / "html" / "index.html",
            "/index.html": UI_DIR / "html" / "index.html",
            "/classic.html": UI_DIR / "html" / "classic.html",
            "/zwave-console.html": UI_DIR / "html" / "zwave-console.html",
        }
        target = pages.get(clean)
        if target is not None:
            return str(target)
        return super().translate_path(path)

    def log_message(self, fmt: str, *args) -> None:
        print(f"{self.address_string()} [{self.log_date_time_string()}] {fmt % args}")

    def send_json(self, payload: dict | list, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, status: int, message: str) -> None:
        self.send_json({"error": message}, status)

    def serve_live_socket(self) -> None:
        upgrade = (self.headers.get("Upgrade") or "").lower()
        key = (self.headers.get("Sec-WebSocket-Key") or "").strip()
        if upgrade != "websocket" or not key:
            self.send_error_json(HTTPStatus.BAD_REQUEST, "WebSocket upgrade required")
            return
        accept = base64.b64encode(hashlib.sha1((key + _WS_GUID).encode()).digest()).decode()
        self.close_connection = True
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.wfile.flush()
        client = LiveClient(self.connection)
        client.ready = True
        LIVE.add(client)
        reader = _SocketReader(self.connection)
        try:
            # An idle page sends nothing. Time out only to send a keepalive ping.
            self.connection.settimeout(30)
            while client.open:
                try:
                    opcode, payload = _read_ws_frame(reader)
                except TimeoutError:
                    client.send_control(0x9, b"")
                    continue
                if opcode == 0x8:
                    client.send_control(0x8, payload[:125])
                    break
                if opcode == 0x9:
                    client.send_control(0xA, payload[:125])
        except (ConnectionError, OSError, ValueError):
            return
        finally:
            client.mark_closed()
            LIVE.discard(client)
            try:
                self.connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

    def do_GET(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        if frigate_bridge.handle(self, path):
            return
        if path == "/api/station/health":
            self.send_json(
                {
                    "status": "ok",
                    "service": "station-api",
                    "uptime_seconds": int(time.monotonic() - STARTED_AT),
                }
            )
            return
        if path == "/api/station/live":
            self.serve_live_socket()
            return
        if match := re.fullmatch(r"/api/station/activity/vlm/(\d+)/snapshot", path):
            path = station_store.vlm_snapshot_path(int(match.group(1)))
            if path is None:
                self.send_error_json(HTTPStatus.NOT_FOUND, "Snapshot not found")
                return
            image = path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Cache-Control", "no-store, max-age=0")
            self.send_header("Content-Length", str(len(image)))
            self.end_headers()
            self.wfile.write(image)
            return
        if path == "/api/station/activity":
            query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            since = (query.get("since") or [""])[0]
            until = (query.get("until") or [""])[0]
            try:
                self.send_json(activity_page(since, until))
            except Exception as error:
                self.log_error("page failed: %s", error)
                self.send_error_json(503, "Station page unavailable")
            return
        page_routes = {
            "/api/station/home": home_page,
            "/api/station/devices": devices_page,
            "/api/station/cameras": cameras_page,
            "/api/station/connectors": connectors_page,
        }
        if path in page_routes:
            try:
                self.send_json(page_routes[path]())
            except Exception as error:
                self.log_error("page failed: %s", error)
                self.send_error_json(503, "Station page unavailable")
            return
        if path == "/api/station/automations":
            try:
                self.send_json({"automations": station_store.read_automations()})
            except OSError as error:
                self.log_error("automations read failed: %s", error)
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Automations could not be read")
            return
        if path == "/api/station/summary":
            try:
                self.send_json(summary())
            except Exception as error:
                self.log_error("summary failed: %s", error)
                self.send_error_json(503, f"Station summary unavailable: {error}")
            return
        if path == "/api/station/zwave/inclusion":
            self.send_json(zwave_inclusion_state() or {"status": "idle"})
            return
        if path == "/api/station/matter/status":
            try:
                self.send_json(matter_status())
            except Exception as error:
                self.log_error("matter status failed: %s", error)
                self.send_error_json(503, "Matter controller is not available")
            return
        if path == "/api/station/matter/commission-status":
            self.send_json(matter_commission_status())
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)", path):
            node_id = int(match.group(1))
            try:
                stored, _header = station_store.read_device_cards()
            except OSError:
                stored = []
            device = next((item for item in stored if item.get("node_id") == node_id), None)
            if device is None:
                network = zwave_network_state() or {}
                device = next(
                    (item for item in network.get("devices", []) if item.get("node_id") == node_id),
                    None,
                )
            if device is None:
                self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                return
            users = read_node_users(node_id, device.get("command_classes") or [])
            self.send_json({**device, "users": users.get("users", []), "fingerprints": users.get("fingerprints", []), "fingerprint_learning": read_fingerprint_learn_status(node_id), "user_method": users.get("method"), "log": read_device_log(node_id)})
            return
        if match := re.fullmatch(
            r"/api/station/camera/([^/]+)/snapshot", path
        ):
            try:
                entity_id = urllib.parse.unquote(match.group(1))
                camera_detail(entity_id)
                image = HA.snapshot(entity_id)
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Cache-Control", "no-store, max-age=0")
                self.send_header("Content-Length", str(len(image)))
                self.end_headers()
                self.wfile.write(image)
            except KeyError:
                self.send_error_json(HTTPStatus.NOT_FOUND, "Camera not found")
            except Exception as error:
                self.send_error_json(502, f"Camera snapshot unavailable: {error}")
            return
        if match := re.fullmatch(r"/api/station/camera/([^/]+)/hls", path):
            try:
                entity_id = urllib.parse.unquote(match.group(1))
                camera_detail(entity_id)
                self.send_json({"url": HA.hls_url(entity_id)})
            except KeyError:
                self.send_error_json(HTTPStatus.NOT_FOUND, "Camera not found")
            except Exception as error:
                self.send_error_json(502, f"Camera stream unavailable: {error}")
            return
        if match := re.fullmatch(r"/api/station/camera/([^/]+)", path):
            try:
                self.send_json(camera_detail(urllib.parse.unquote(match.group(1))))
            except KeyError:
                self.send_error_json(404, "Camera not found")
            except Exception as error:
                self.send_error_json(502, f"Camera detail unavailable: {error}")
            return
        if path.startswith("/api/station/ha-hls/"):
            prefix = "/api/station/ha-hls/"
            upstream_path = "/api/hls/" + (path[len(prefix):] if path.startswith(prefix) else path)
            query = urllib.parse.urlsplit(self.path).query
            if query:
                upstream_path += "?" + query
            self.proxy_stream(upstream_path)
            return
        super().do_GET()

    def read_json_body(self, limit: int = 16_384) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise ValueError("Invalid request length") from error
        if length < 0 or length > limit:
            raise ValueError("Request body is too large")
        body = self.rfile.read(length) if length else b"{}"
        payload = json.loads(body)
        if not isinstance(payload, dict):
            raise ValueError("Request body must be a JSON object")
        return payload

    def do_POST(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        try:
            limit = 262_144 if path == "/api/station/automations" else 16_384
            payload = self.read_json_body(limit)
        except (ValueError, json.JSONDecodeError) as error:
            self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            return
        if path == "/api/station/automations":
            try:
                saved = station_store.replace_automations(payload.get("automations"))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except OSError as error:
                self.log_error("automations write failed: %s", error)
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Automations could not be saved")
            else:
                self.send_json({"automations": saved})
            return
        if path == "/api/station/activity/vlm":
            try:
                self.send_json(record_vlm_activity(payload), HTTPStatus.CREATED)
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except OSError as error:
                self.log_error("vlm activity failed: %s", error)
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Activity could not be saved")
            return
        if path == "/api/station/activity/review":
            ids = payload.get("ids")
            if not isinstance(ids, list) or len(ids) > 200:
                self.send_error_json(HTTPStatus.BAD_REQUEST, "ids must be a list of at most 200 event ids")
                return
            try:
                updated = station_store.review_activity(ids)
            except OSError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Activity could not be updated")
                self.log_error("activity review failed: %s", error)
                return
            self.send_json({"reviewed": updated})
            return
        if path == "/api/station/areas":
            try:
                self.send_json(add_station_area(payload.get("name")))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            return
        if path == "/api/station/areas/rename":
            try:
                self.send_json(rename_station_area(payload.get("from"), payload.get("to")))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            return
        if path == "/api/station/areas/delete":
            try:
                self.send_json(delete_station_area(payload.get("name")))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            return
        if match := re.fullmatch(r"/api/station/devices/([^/]+)/area", path):
            try:
                self.send_json(assign_device_area(urllib.parse.unquote(match.group(1)), payload.get("area")))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            return
        if path == "/api/station/system/zwave-js-server/restart":
            try:
                result = restart_zwave_js_server()
            except RuntimeError as error:
                self.log_error("Z-Wave JS Server restart failed: %s", error)
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            else:
                self.send_json(result)
            return
        if path == "/api/station/matter/wifi-challenge":
            try:
                self.send_json(matter_begin_wifi_prompt())
            except Exception as error:
                self.log_error("matter wifi prompt failed")
                self.send_error_json(502, str(error) or "Wi-Fi credentials were not provided")
            return
        if path == "/api/station/matter/wifi-credentials":
            try:
                self.send_json(matter_submit_wifi(payload))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            return
        if path == "/api/station/matter/commission":
            try:
                self.send_json(matter_commission(payload))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except Exception as error:
                self.log_error("matter commission failed: %s", error)
                self.send_error_json(502, str(error) or "Matter commissioning failed")
            return
        if path == "/api/station/zwave/inclusion/start":
            try:
                job = start_zwave_inclusion(
                    str(payload.get("name", "")),
                    str(payload.get("area", "")),
                    str(payload.get("security_mode", "s2")),
                    pairing_mode=str(payload.get("pairing_mode", "classic")),
                    qr_code=str(payload.get("qr_code", "")),
                )
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.CONFLICT, str(error))
            else:
                self.send_json(job, HTTPStatus.ACCEPTED)
            return
        if path == "/api/station/zwave/exclusion/start":
            try:
                job = start_zwave_inclusion(
                    "",
                    "",
                    "s2",
                    operation="exclusion",
                )
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.CONFLICT, str(error))
            else:
                self.send_json(job, HTTPStatus.ACCEPTED)
            return
        if path == "/api/station/zwave/inclusion/cancel":
            with _zwave_job_lock:
                job = _zwave_job
            if job is None:
                self.send_error_json(HTTPStatus.NOT_FOUND, "No Z-Wave inclusion job was found")
            else:
                self.send_json(job.cancel())
            return
        if path == "/api/station/zwave/inclusion/pin":
            with _zwave_job_lock:
                job = _zwave_job
            if job is None:
                self.send_error_json(HTTPStatus.NOT_FOUND, "No Z-Wave inclusion job was found")
                return
            try:
                result = job.submit_pin(str(payload.get("pin", "")))
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.CONFLICT, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/users", path):
            node_id = int(match.group(1))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                result = add_lock_user(node_id, payload, device.get("command_classes") or [])
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to add user")
                self.log_error("add user failed: %s", error)
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/users/(\d+)/fingerprints", path):
            node_id = int(match.group(1))
            user_id = int(match.group(2))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                slot = payload.get("slot")
                timeout = payload.get("timeout")
                result = start_fingerprint_learn(node_id, user_id, slot, timeout, device.get("command_classes") or [])
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to start fingerprint learning")
                self.log_error("start fingerprint learning failed: %s", error)
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/fingerprints/cancel", path):
            node_id = int(match.group(1))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                result = cancel_fingerprint_learn(node_id, device.get("command_classes") or [])
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to cancel fingerprint learning")
                self.log_error("cancel fingerprint learning failed: %s", error)
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/users/(\d+)/fingerprints/(\d+)/delete", path):
            node_id = int(match.group(1))
            user_id = int(match.group(2))
            slot = int(match.group(3))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                result = delete_fingerprint(node_id, user_id, slot, device.get("command_classes") or [])
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to delete fingerprint")
                self.log_error("delete fingerprint failed: %s", error)
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/users/(\d+)/delete", path):
            node_id = int(match.group(1))
            user_id = int(match.group(2))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                result = delete_lock_user(node_id, user_id, device.get("command_classes") or [])
                self.send_json(result, HTTPStatus.ACCEPTED)
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to delete user")
                self.log_error("delete user failed: %s", error)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/users/(\d+)", path):
            node_id = int(match.group(1))
            user_id = int(match.group(2))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                result = update_lock_user(node_id, user_id, payload, device.get("command_classes") or [])
                self.send_json(result, HTTPStatus.ACCEPTED)
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to update user")
                self.log_error("update user failed: %s", error)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/users/(\d+)/state", path):
            node_id = int(match.group(1))
            user_id = int(match.group(2))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                if "active" not in payload:
                    raise ValueError("User active state is required")
                result = set_lock_user_active(node_id, user_id, bool(payload.get("active")), device.get("command_classes") or [])
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to update user state")
                self.log_error("update user state failed: %s", error)
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/info", path):
            node_id = int(match.group(1))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                result = set_node_device_info(node_id, payload)
                self.send_json(result, HTTPStatus.ACCEPTED)
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to update device info")
                self.log_error("update device info failed: %s", error)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/configuration", path):
            node_id = int(match.group(1))
            try:
                network = zwave_network_state() or {}
                device = next((item for item in network.get("devices", []) if item.get("node_id") == node_id), None)
                if device is None:
                    self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
                    return
                if "Configuration" not in (device.get("command_classes") or []):
                    self.send_error_json(HTTPStatus.CONFLICT, "This device does not expose Configuration CC")
                    return
                readings = next((feature.get("readings") or [] for feature in device.get("features") or [] if feature.get("id") == "configuration"), [])
                result = set_zwave_configuration(node_id, payload.get("parameter"), payload.get("value"), readings, payload.get("property_key"), device.get("status_label") == "Asleep")
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            except Exception as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, "Unable to update configuration")
                self.log_error("configuration update failed: %s", error)
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/switch", path):
            action = str(payload.get("action", ""))
            if action not in {"on", "off"}:
                self.send_error_json(HTTPStatus.BAD_REQUEST, "Switch action must be on or off")
                return
            try:
                result = set_zwave_switch(int(match.group(1)), action == "on")
            except KeyError:
                self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
            except ValueError as error:
                self.send_error_json(HTTPStatus.CONFLICT, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/thermostat", path):
            try:
                result = set_zwave_thermostat(int(match.group(1)), payload)
            except KeyError:
                self.send_error_json(HTTPStatus.NOT_FOUND, "Z-Wave node not found")
            except ValueError as error:
                self.send_error_json(HTTPStatus.BAD_REQUEST, str(error))
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        if match := re.fullmatch(r"/api/station/zwave/node/(\d+)/lock", path):
            action = str(payload.get("action", ""))
            if action not in {"lock", "unlock"}:
                self.send_error_json(HTTPStatus.BAD_REQUEST, "Lock action must be lock or unlock")
                return
            try:
                result = set_zwave_lock(int(match.group(1)), action == "lock")
            except RuntimeError as error:
                self.send_error_json(HTTPStatus.BAD_GATEWAY, str(error))
            else:
                self.send_json(result, HTTPStatus.ACCEPTED)
            return
        self.send_error_json(HTTPStatus.NOT_FOUND, "API route not found")

    def proxy_stream(self, upstream_path: str, *, retry: bool = True) -> None:
        if not HA.available:
            self.send_error_json(502, "Home Assistant token is not configured")
            return
        request = urllib.request.Request(
            HA_BASE + upstream_path,
            headers={"Authorization": f"Bearer {HA.state.access_token}"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as upstream:
                body = upstream.read()
                content_type = upstream.headers.get("Content-Type", "application/octet-stream")
                if upstream.headers.get("Content-Encoding", "").lower() == "gzip":
                    body = gzip.decompress(body)
        except urllib.error.HTTPError as error:
            if error.code == HTTPStatus.UNAUTHORIZED and retry:
                HA.refresh_access_token()
                self.proxy_stream(upstream_path, retry=False)
                return
            if error.code in {HTTPStatus.NOT_FOUND, HTTPStatus.GONE}:
                HA.drop_stream_cache(upstream_path)
            self.send_error_json(502, f"Stream proxy unavailable: {error}")
            return
        except Exception as error:
            self.send_error_json(502, f"Stream proxy unavailable: {error}")
            return
        if "mpegurl" in content_type or upstream_path.endswith(".m3u8"):
            text = body.decode("utf-8", errors="replace")
            text = text.replace("/api/hls/", "/api/station/ha-hls/")
            body = text.encode()
            content_type = "application/vnd.apple.mpegurl"
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store" if body[:7] == b"#EXTM3U" else "public, max-age=3")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def _automation_delay(action: dict) -> float:
    try:
        value = float(action.get("value") or 0)
    except (TypeError, ValueError):
        return 0
    unit = str(action.get("unit") or "seconds")
    if unit == "minutes":
        value *= 60
    elif unit == "hours":
        value *= 3600
    return max(0.0, min(value, 24 * 60 * 60))


def _run_device_action(action: dict, devices: dict[str, dict]) -> None:
    device = devices.get(str(action.get("device") or ""))
    node_id = device.get("node_id") if isinstance(device, dict) else None
    if not isinstance(node_id, int):
        raise ValueError("Action device is not a controllable Z-Wave node")
    command = str(action.get("command") or "")
    if command in {"lock", "unlock"}:
        set_zwave_lock(node_id, command == "lock")
        return
    if command in {"on", "off"}:
        set_zwave_switch(node_id, command == "on")
        return
    if command.startswith("mode:"):
        set_zwave_thermostat(node_id, {"action": "mode", "value": int(command.split(":", 1)[1])})
        return
    if command.startswith("fan:"):
        set_zwave_thermostat(node_id, {"action": "fan_mode", "value": int(command.split(":", 1)[1])})
        return
    raise ValueError(f"Unsupported device command: {command}")


def _sun_hours(moment, latitude: float, longitude: float) -> tuple[float | None, float | None]:
    import math

    day = moment.timetuple().tm_yday
    zenith = math.radians(90.833)

    def hours(rising: bool) -> float | None:
        lng_hour = longitude / 15
        approximate = day + ((6 if rising else 18) - lng_hour) / 24
        anomaly = (0.9856 * approximate) - 3.289
        true_long = anomaly + (1.916 * math.sin(math.radians(anomaly))) + (0.020 * math.sin(math.radians(2 * anomaly))) + 282.634
        true_long %= 360
        right_ascension = math.degrees(math.atan(0.91764 * math.tan(math.radians(true_long)))) % 360
        right_ascension += (math.floor(true_long / 90) * 90) - (math.floor(right_ascension / 90) * 90)
        right_ascension /= 15
        sine_declination = 0.39782 * math.sin(math.radians(true_long))
        cosine_declination = math.cos(math.asin(sine_declination))
        cosine_hour = (math.cos(zenith) - (sine_declination * math.sin(math.radians(latitude)))) / (cosine_declination * math.cos(math.radians(latitude)))
        if cosine_hour > 1 or cosine_hour < -1:
            return None
        hour = 360 - math.degrees(math.acos(cosine_hour)) if rising else math.degrees(math.acos(cosine_hour))
        local_time = (hour / 15) + right_ascension - (0.06571 * approximate) - 6.622
        return (local_time - lng_hour) % 24

    return hours(True), hours(False)


def _clock_from_hours(moment, hours: float | None):
    from datetime import timedelta

    if hours is None:
        return None
    midnight = moment.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight + timedelta(hours=hours)


_AUTOMATION_PLACE = None


def automation_place() -> tuple[float, float]:
    global _AUTOMATION_PLACE
    if _AUTOMATION_PLACE is None:
        latitude, longitude = 31.2304, 121.4737
        try:
            _, config, _ = _ha_view()
            if isinstance(config.get("latitude"), (int, float)) and not isinstance(config.get("latitude"), bool):
                latitude = float(config["latitude"])
            if isinstance(config.get("longitude"), (int, float)) and not isinstance(config.get("longitude"), bool):
                longitude = float(config["longitude"])
        except Exception:
            pass
        _AUTOMATION_PLACE = (latitude, longitude)
    return _AUTOMATION_PLACE


def _sun_moments(moment):
    from datetime import datetime, timedelta, timezone

    latitude, longitude = automation_place()
    sunrise, sunset = _sun_hours(moment, latitude, longitude)

    def local(hours):
        if hours is None:
            return None
        utc = datetime(moment.year, moment.month, moment.day, tzinfo=timezone.utc) + timedelta(hours=hours)
        return utc.astimezone(moment.tzinfo)

    return {"sunrise": local(sunrise), "sunset": local(sunset)}


def _compare_number(op: object, current: float, threshold: float) -> bool:
    if str(op) == "below":
        return current < threshold
    return current > threshold


def _within_clock(moment, start_hour, start_minute, end_hour, end_minute) -> bool:
    def minutes(hour, minute) -> int | None:
        hour_text = str(hour or "").zfill(2) if str(hour or "").isdigit() else ""
        minute_text = str(minute or "").zfill(2) if str(minute or "").isdigit() else ""
        if not hour_text or not minute_text:
            return None
        return int(hour_text) * 60 + int(minute_text)

    start = minutes(start_hour, start_minute)
    end = minutes(end_hour, end_minute)
    if start is None or end is None:
        return False
    current = moment.hour * 60 + moment.minute
    if start <= end:
        return start <= current <= end
    return current >= start or current <= end


def _condition_met(condition: dict, devices: dict[str, dict], moment, sun: dict) -> bool:
    kind = condition.get("type")
    device = devices.get(str(condition.get("device") or ""))
    if kind == "device":
        return str(condition.get("state") or "") in station_store.automation_device_states(device or {})
    if kind == "online":
        return bool(device and device.get("online"))
    if kind == "numeric":
        page = str((device or {}).get("sensor_page") or "")
        order = {"climate": ("temperature", "humidity"), "water": ("humidity",), "power": ("power",)}.get(page, ("temperature", "humidity", "power"))
        for reading_kind in order:
            current = station_store.automation_reading(device or {}, reading_kind)
            if current is None:
                continue
            try:
                threshold = float(condition.get("value") or 0)
            except (TypeError, ValueError):
                return False
            return _compare_number(condition.get("op"), current, threshold)
        return False
    if kind == "time":
        return _within_clock(moment, condition.get("hour"), condition.get("minute"), condition.get("endHour"), condition.get("endMinute"))
    if kind == "day":
        days = {part for part in str(condition.get("week") or "").split(",") if part}
        return str(moment.isoweekday()) in days
    if kind == "sun":
        sunrise = sun.get("sunrise")
        sunset = sun.get("sunset")
        if condition.get("state") == "before-sunrise":
            return sunrise is not None and moment < sunrise
        return sunset is not None and moment >= sunset
    if kind == "group":
        children = [item for item in condition.get("children") or [] if isinstance(item, dict)]
        results = [_condition_met(item, devices, moment, sun) for item in children]
        if condition.get("logic") == "or":
            return any(results)
        return all(results) if results else False
    return False


def _conditions_pass(config: dict, devices: dict[str, dict], moment, sun: dict) -> bool:
    conditions = [item for item in config.get("conditions") or [] if isinstance(item, dict)]
    if not conditions:
        return True
    results = [_condition_met(item, devices, moment, sun) for item in conditions]
    logic = config.get("conditionLogic") or "and"
    if logic == "or":
        return any(results)
    if logic == "not":
        return not any(results)
    return all(results)


def _trigger_fired(trigger: dict, moment, devices, current_states, previous_states, current_numbers, previous_numbers, new_events, sun, seeded: bool) -> bool:
    kind = trigger.get("type")
    if kind == "time":
        return station_store._clock_matches(trigger, moment)
    if kind == "schedule":
        return station_store._schedule_matches(trigger, moment)
    if kind == "sun":
        target = sun.get("sunrise") if trigger.get("state") == "sunrise" else sun.get("sunset")
        return target is not None and target.hour == moment.hour and target.minute == moment.minute
    if kind == "event":
        code = str(trigger.get("text") or "")
        return any(station_store.automation_event_code(entry) == code for entry in new_events)
    device_id = str(trigger.get("device") or "")
    if kind in {"device", "sensor", "contact"}:
        if not seeded:
            return False
        wanted = str(trigger.get("state") or "")
        return wanted in current_states.get(device_id, set()) and wanted not in previous_states.get(device_id, set())
    if kind in {"temperature", "humidity", "power"}:
        if not seeded:
            return False
        current = current_numbers.get((device_id, kind))
        if current is None:
            return False
        try:
            threshold = float(trigger.get("value") or 0)
        except (TypeError, ValueError):
            return False
        now_true = _compare_number(trigger.get("op"), current, threshold)
        previous = previous_numbers.get((device_id, kind))
        before = False if previous is None else _compare_number(trigger.get("op"), previous, threshold)
        return now_true and not before
    return False


_AUTOMATION_MEMORY = {"seeded": False, "states": {}, "numbers": {}, "events": set(), "hits": {}}


def _execute_automation(rule: dict, devices: dict[str, dict], depth: int = 0) -> None:
    if depth > 3:
        return
    actions = (rule.get("config") or {}).get("actions") or []
    _run_action_list([item for item in actions if isinstance(item, dict)], rule, devices, depth)


def _run_action_list(actions: list[dict], rule: dict, devices: dict[str, dict], depth: int) -> None:
    index = 0
    while index < len(actions):
        action = actions[index]
        kind = action.get("type")
        try:
            if kind == "repeat":
                try:
                    times = int(float(action.get("value") or 1))
                except (TypeError, ValueError):
                    times = 1
                times = max(1, min(times, 20))
                for _ in range(times):
                    _run_action_list(actions[index + 1:], rule, devices, depth)
                return
            if kind == "delay":
                time.sleep(_automation_delay(action))
            elif kind == "device":
                _run_device_action(action, devices)
            elif kind == "scene":
                for command in action.get("commands") or []:
                    if isinstance(command, dict):
                        _run_device_action({"device": command.get("device"), "command": command.get("command")}, devices)
            elif kind == "notify":
                station_store.append_activity(0, "notice", str(action.get("text") or rule.get("name") or "Automation"), "Automation")
            elif kind == "wait":
                _wait_for_state(action, devices)
            elif kind == "branch":
                wanted = str(action.get("state") or "")
                current = station_store.automation_device_states(devices.get(str(action.get("device") or "")) or {})
                if wanted and wanted in current:
                    _run_device_action({"device": action.get("device2"), "command": action.get("command")}, devices)
                else:
                    _run_device_action({"device": action.get("device3"), "command": action.get("command2")}, devices)
            elif kind == "parallel":
                errors: list[Exception] = []

                def run_one(device_id, command) -> None:
                    try:
                        _run_device_action({"device": device_id, "command": command}, devices)
                    except Exception as error:
                        errors.append(error)

                first = threading.Thread(target=run_one, args=(action.get("device"), action.get("command")))
                second = threading.Thread(target=run_one, args=(action.get("device2"), action.get("command2")))
                first.start()
                second.start()
                first.join()
                second.join()
                if errors:
                    raise errors[0]
            elif kind == "automation":
                _run_named_automation(action, rule, devices, depth)
            elif kind == "variable":
                station_store.set_automation_variable(str(action.get("text") or ""), str(action.get("state") or ""))
            elif kind == "webhook":
                _post_webhook(rule, str(action.get("text") or ""))
            else:
                print(f"automation {rule.get('id')} skipped unsupported action {kind}", flush=True)
        except Exception as error:
            print(f"automation {rule.get('id')} action failed: {error}", flush=True)
        index += 1


def _wait_for_state(action: dict, devices: dict[str, dict]) -> None:
    try:
        minutes = float(action.get("value") or 2)
    except (TypeError, ValueError):
        minutes = 2
    deadline = time.monotonic() + max(1.0, min(minutes, 30.0)) * 60
    wanted = str(action.get("state") or "")
    device_id = str(action.get("device") or "")
    while time.monotonic() <= deadline:
        current = devices.get(device_id) or {}
        if wanted and wanted in station_store.automation_device_states(current):
            return
        time.sleep(2)
        try:
            refreshed = {item.get("id"): item for item in devices_page().get("devices") or [] if item.get("id")}
        except Exception:
            refreshed = {}
        if device_id in refreshed:
            devices[device_id] = refreshed[device_id]


def _run_named_automation(action: dict, rule: dict, devices: dict[str, dict], depth: int) -> None:
    name = str(action.get("text") or "")
    command = str(action.get("command") or "run")
    target = next((item for item in station_store.read_automations() if item.get("name") == name and item.get("id") != rule.get("id")), None)
    if target is None:
        raise ValueError(f"Automation {name or 'rule'} was not found")
    if command == "enable":
        station_store.set_automation_state(str(target["id"]), "active")
        return
    if command == "disable":
        station_store.set_automation_state(str(target["id"]), "paused")
        return
    _execute_automation(target, devices, depth + 1)


def _post_webhook(rule: dict, url: str) -> None:
    if not url.startswith(("http://", "https://")):
        raise ValueError("Webhook URL must start with http:// or https://")
    body = json.dumps({"automation": rule.get("name"), "id": rule.get("id")}).encode()
    request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=8) as response:
        response.read(1024)


_AUTOMATION_RUNNING: set[str] = set()
_AUTOMATION_GUARD = threading.Lock()


_AUTOMATION_ZONE = None


def _pacific_offset(utc):
    from datetime import datetime, timedelta, timezone

    def nth_sunday(year: int, month: int, index: int) -> int:
        day = 1
        seen = 0
        while True:
            if datetime(year, month, day).weekday() == 6:
                seen += 1
                if seen == index:
                    return day
            day += 1

    start = datetime(utc.year, 3, nth_sunday(utc.year, 3, 2), 10, tzinfo=timezone.utc)
    end = datetime(utc.year, 11, nth_sunday(utc.year, 11, 1), 9, tzinfo=timezone.utc)
    return timedelta(hours=-7 if start <= utc < end else -8)


def automation_now():
    global _AUTOMATION_ZONE
    from datetime import datetime, timezone

    utc = datetime.now(timezone.utc)
    zone = timezone(_pacific_offset(utc))
    _AUTOMATION_ZONE = zone
    return utc.astimezone(zone)


def run_due_automations(moment: datetime | None = None) -> None:
    moment = moment or automation_now()
    listed = devices_page().get("devices") or []
    devices = {item.get("id"): item for item in listed if item.get("id")}
    events = activity_events(listed, limit=100)
    memory = _AUTOMATION_MEMORY
    new_events = []
    if memory["seeded"]:
        for entry in events:
            event_id = entry.get("id")
            if event_id in memory["events"]:
                continue
            if event_id is not None:
                memory["events"].add(event_id)
            new_events.append(entry)
    else:
        memory["events"].update(entry.get("id") for entry in events if entry.get("id") is not None)
    current_states = {device_id: station_store.automation_device_states(device) for device_id, device in devices.items()}
    current_numbers = {}
    for device_id, device in devices.items():
        for kind in ("temperature", "humidity", "power"):
            value = station_store.automation_reading(device, kind)
            if value is not None:
                current_numbers[(device_id, kind)] = value
    sun = _sun_moments(moment)
    now_mono = time.monotonic()
    for rule in station_store.read_automations():
        if rule.get("state") != "active":
            continue
        config = rule.get("config") if isinstance(rule.get("config"), dict) else {}
        triggers = [item for item in config.get("triggers") or [] if isinstance(item, dict)]
        if not triggers:
            continue
        matched = []
        for index, trigger in enumerate(triggers):
            if _trigger_fired(trigger, moment, devices, current_states, memory["states"], current_numbers, memory["numbers"], new_events, sun, memory["seeded"]):
                matched.append(index)
                key = (rule.get("id"), index)
                previous_hit = memory["hits"].get(key, 0)
                if trigger.get("type") not in {"time", "schedule", "sun"} or now_mono - previous_hit >= 50:
                    memory["hits"][key] = now_mono
        window = 60
        try:
            window = max(1, int(config.get("triggerWindow") or 60))
        except (TypeError, ValueError):
            window = 60
        if config.get("triggerLogic") == "and":
            ready = all(now_mono - memory["hits"].get((rule.get("id"), index), -10**9) <= window for index in range(len(triggers)))
        else:
            ready = bool(matched)
        if not ready or not _conditions_pass(config, devices, moment, sun):
            continue
        if config.get("triggerLogic") == "and":
            signature = tuple(int(memory["hits"].get((rule.get("id"), index), 0)) for index in range(len(triggers)))
            slot = f"{rule.get('id')}:and:{signature}"
        else:
            matched_kinds = {triggers[index].get("type") for index in matched}
            if matched_kinds <= {"time", "schedule", "sun"}:
                slot = f"{rule.get('id')}:{moment.strftime('%Y-%m-%dT%H:%M')}"
            else:
                slot = f"{rule.get('id')}:edge:{moment.strftime('%Y-%m-%dT%H:%M:%S')}"
        rule_id = str(rule.get("id") or "")
        mode = str(config.get("mode") or "single")
        if not station_store.claim_automation_fire(rule_id, slot):
            continue
        limit = 1
        try:
            limit = max(1, int(config.get("limit") or 1))
        except (TypeError, ValueError):
            limit = 1
        with _AUTOMATION_GUARD:
            running = sum(1 for item in _AUTOMATION_RUNNING if item.startswith(f"{rule_id}:"))
            if mode in {"single", "restart"} and running:
                continue
            if mode in {"queued", "parallel"} and running >= limit:
                continue
            token = f"{rule_id}:{slot}"
            _AUTOMATION_RUNNING.add(token)
        print(f"automation {rule.get('name') or rule_id} running", flush=True)
        threading.Thread(target=_finish_automation, args=(rule, devices, token), name=f"automation-{rule_id[:8]}", daemon=True).start()
    memory["states"] = current_states
    memory["numbers"] = current_numbers
    memory["seeded"] = True


def _finish_automation(rule: dict, devices: dict[str, dict], token: str) -> None:
    try:
        _execute_automation(rule, devices)
    finally:
        with _AUTOMATION_GUARD:
            _AUTOMATION_RUNNING.discard(token)


def automation_runner() -> None:
    while True:
        try:
            run_due_automations()
        except Exception as error:
            print(f"automation runner failed: {error}", flush=True)
        time.sleep(15)


def main() -> None:
    station_store.ensure_ready()
    threading.Thread(target=watch_lock_notifications, name="zwave-lock-log", daemon=True).start()
    threading.Thread(target=automation_runner, name="automation-runner", daemon=True).start()
    threading.Thread(target=live_snapshot_loop, name="station-live-snapshot", daemon=True).start()
    threading.Thread(target=lambda: summary(live=True), name="station-store-seed", daemon=True).start()
    UI_DIR.mkdir(parents=True, exist_ok=True)
    mimetypes.add_type("application/vnd.apple.mpegurl", ".m3u8")
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Xthings Station UI/API listening on 0.0.0.0:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
