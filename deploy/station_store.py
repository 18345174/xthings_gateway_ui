"""Station-owned storage on the RK3568.

Activity, rooms, automations, and lock-user metadata live in one local SQLite file.
Z-Wave JS, Home Assistant, Matter, and network keys stay in their own stores.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path

VISIBLE_ACTIVITY_KINDS = frozenset({
    "lock",
    "unlock",
    "alert",
    "notice",
    "fingerprint_add",
    "fingerprint_delete",
})
ACTIVITY_KEEP_PER_NODE = 500
ACTIVITY_KEEP_SECONDS = 180 * 24 * 60 * 60

_LOCK = threading.Lock()


def db_path() -> Path:
    return Path(os.getenv("STATION_DB_FILE", "/opt/xthings-station/data/zwave/station.db"))


def _areas_file() -> Path:
    return Path(os.getenv("STATION_AREAS_FILE", "/opt/xthings-station/data/areas.json"))


def _users_file() -> Path:
    return Path(os.getenv("STATION_USER_METADATA_FILE", "/opt/xthings-station/data/zwave/user-metadata.json"))


def _activity_file() -> Path:
    return Path(os.getenv("STATION_ZWAVE_LOG_FILE", "/opt/xthings-station/data/zwave/device-log.jsonl"))


def _connect() -> sqlite3.Connection:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=5, isolation_level=None)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA synchronous=NORMAL")
    connection.execute("PRAGMA busy_timeout=5000")
    return connection


def _protect_files() -> None:
    path = db_path()
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(str(path) + suffix)
        if candidate.exists():
            os.chmod(candidate, 0o600)


def _schema(connection: sqlite3.Connection) -> None:
    connection.execute(
        "CREATE TABLE IF NOT EXISTS station_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)"
    )
    connection.execute(
        "CREATE TABLE IF NOT EXISTS areas (name TEXT PRIMARY KEY, position INTEGER NOT NULL, is_default INTEGER NOT NULL DEFAULT 0)"
    )
    connection.execute(
        "CREATE TABLE IF NOT EXISTS area_assignments (device_id TEXT PRIMARY KEY, area TEXT NOT NULL)"
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS lock_users (
            node_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            pin TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (node_id, user_id)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS lock_credentials (
            node_id INTEGER NOT NULL,
            credential_uuid TEXT NOT NULL,
            user_id INTEGER NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            PRIMARY KEY (node_id, credential_uuid)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS activity_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            time TEXT NOT NULL,
            node_id INTEGER NOT NULL,
            kind TEXT NOT NULL,
            message TEXT NOT NULL,
            operation_method TEXT NOT NULL DEFAULT '',
            user_id INTEGER,
            user_name TEXT NOT NULL DEFAULT ''
        )
        """
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS activity_node_time ON activity_events(node_id, time DESC, id DESC)"
    )
    columns = {row[1] for row in connection.execute("PRAGMA table_info(activity_events)")}
    if "reviewed" not in columns:
        connection.execute("ALTER TABLE activity_events ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0")
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS vlm_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            created_at TEXT NOT NULL,
            camera TEXT NOT NULL,
            entity_id TEXT NOT NULL DEFAULT '',
            behavior TEXT NOT NULL,
            people INTEGER NOT NULL DEFAULT 0,
            risk_level TEXT NOT NULL DEFAULT 'none',
            risk_reason TEXT NOT NULL DEFAULT ''
        )
        """
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS vlm_events_time ON vlm_events(created_at DESC, id DESC)"
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS vlm_hour_counts (
            hour TEXT PRIMARY KEY,
            count INTEGER NOT NULL
        )
        """
    )
    seeded = connection.execute(
        "SELECT value FROM station_meta WHERE key='vlm_hour_seed'"
    ).fetchone()
    if seeded is None:
        connection.execute(
            """
            INSERT INTO vlm_hour_counts(hour, count)
            SELECT substr(created_at, 1, 13), COUNT(*)
            FROM vlm_events
            GROUP BY substr(created_at, 1, 13)
            ON CONFLICT(hour) DO UPDATE SET count = excluded.count
            """
        )
        connection.execute(
            "INSERT INTO station_meta(key, value) VALUES('vlm_hour_seed', '1')"
        )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS device_cards (
            node_id INTEGER PRIMARY KEY,
            card_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS automations (
            id TEXT PRIMARY KEY,
            position INTEGER NOT NULL,
            name TEXT NOT NULL,
            icon TEXT NOT NULL,
            state TEXT NOT NULL,
            config_json TEXT NOT NULL,
            summary_trigger TEXT NOT NULL DEFAULT '',
            summary_condition TEXT NOT NULL DEFAULT '',
            summary_action TEXT NOT NULL DEFAULT ''
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS automation_fires (
            automation_id TEXT NOT NULL,
            slot TEXT NOT NULL,
            fired_at TEXT NOT NULL,
            PRIMARY KEY (automation_id, slot)
        )
        """
    )
    connection.execute(
        """
        CREATE TABLE IF NOT EXISTS automation_variables (
            name TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
        """
    )


def _text(value: object, limit: int) -> str:
    if isinstance(value, dict):
        value = value.get("name") or value.get("user_name") or ""
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]


def _pin(value: object) -> str:
    if not isinstance(value, str):
        return ""
    text = value.strip()
    return text if text.isdigit() and 4 <= len(text) <= 10 else ""


def _normalize_method(message: str, stored: str) -> str:
    if stored == "Credential" and "Credential " in message:
        stored = "Keypad"
    if stored:
        return stored[:40]
    if "RF lock operation" in message or "RF unlock operation" in message:
        return "RF"
    if "Keypad lock operation" in message or "Keypad unlock operation" in message:
        return "Keypad"
    if "Manual lock operation" in message or "Manual unlock operation" in message:
        return "Manual"
    if "Auto lock" in message:
        return "Auto Lock"
    return ""


def _activity_row(row: sqlite3.Row, include_node: bool) -> dict:
    message = str(row["message"] or "")
    user_id = row["user_id"]
    item = {
        "time": row["time"],
        "kind": row["kind"],
        "message": message[:180],
        "operation_method": _normalize_method(message, str(row["operation_method"] or "")),
        "user_id": user_id if isinstance(user_id, int) else None,
        "user_name": str(row["user_name"] or ""),
        "id": row["id"],
        "reviewed": bool(row["reviewed"]),
    }
    if include_node:
        item["node_id"] = row["node_id"]
    return item


def _prune_activity(connection: sqlite3.Connection) -> None:
    cutoff = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - ACTIVITY_KEEP_SECONDS))
    connection.execute("DELETE FROM activity_events WHERE time < ?", (cutoff,))
    connection.execute(
        """
        DELETE FROM activity_events
        WHERE id IN (
            SELECT id FROM (
                SELECT id, ROW_NUMBER() OVER (
                    PARTITION BY node_id ORDER BY time DESC, id DESC
                ) AS n
                FROM activity_events
            )
            WHERE n > ?
        )
        """,
        (ACTIVITY_KEEP_PER_NODE,),
    )


def _retire(path: Path) -> None:
    if not path.exists():
        return
    backup = path.with_name(path.name + ".before-sqlite")
    if not backup.exists():
        path.replace(backup)


def _write_areas_unlocked(connection: sqlite3.Connection, store: dict) -> None:
    areas = []
    for name in store.get("areas") if isinstance(store.get("areas"), list) else []:
        text = _text(name, 80)
        if text and text not in areas:
            areas.append(text)
    default = _text(store.get("default"), 80)
    assignments = store.get("assignments") if isinstance(store.get("assignments"), dict) else {}
    connection.execute("DELETE FROM areas")
    connection.execute("DELETE FROM area_assignments")
    for position, name in enumerate(areas):
        connection.execute(
            "INSERT INTO areas(name, position, is_default) VALUES(?, ?, ?)",
            (name, position, 1 if name == default else 0),
        )
    for key, value in assignments.items():
        device_id = _text(key, 120)
        area = _text(value, 80)
        if device_id and area:
            connection.execute(
                "INSERT OR REPLACE INTO area_assignments(device_id, area) VALUES(?, ?)",
                (device_id, area),
            )


def _save_users_unlocked(connection: sqlite3.Connection, node_id: int, metadata: dict) -> None:
    connection.execute("DELETE FROM lock_users WHERE node_id=?", (node_id,))
    connection.execute("DELETE FROM lock_credentials WHERE node_id=?", (node_id,))
    if not isinstance(metadata, dict):
        return
    for key, value in metadata.items():
        if key == "_credentials":
            continue
        try:
            user_id = int(key)
        except (TypeError, ValueError):
            continue
        if isinstance(value, str):
            name, pin = _text(value, 80), ""
        elif isinstance(value, dict):
            name = _text(value.get("name") or value.get("user_name"), 80)
            pin = _pin(value.get("pin"))
        else:
            continue
        connection.execute(
            "INSERT INTO lock_users(node_id, user_id, name, pin) VALUES(?, ?, ?, ?)",
            (node_id, user_id, name, pin),
        )
    credentials = metadata.get("_credentials")
    if not isinstance(credentials, dict):
        return
    for credential_uuid, item in credentials.items():
        if not isinstance(credential_uuid, str) or not credential_uuid.strip() or not isinstance(item, dict):
            continue
        user_id = item.get("user_id")
        if not isinstance(user_id, int):
            continue
        connection.execute(
            """
            INSERT INTO lock_credentials(node_id, credential_uuid, user_id, name)
            VALUES(?, ?, ?, ?)
            """,
            (node_id, credential_uuid.strip()[:128], user_id, _text(item.get("name"), 80)),
        )


def _read_users_unlocked(connection: sqlite3.Connection, node_id: int) -> dict:
    metadata: dict = {}
    for row in connection.execute(
        "SELECT user_id, name, pin FROM lock_users WHERE node_id=? ORDER BY user_id",
        (node_id,),
    ):
        metadata[str(row["user_id"])] = {"name": row["name"] or "", "pin": row["pin"] or ""}
    credentials = {}
    for row in connection.execute(
        "SELECT credential_uuid, user_id, name FROM lock_credentials WHERE node_id=?",
        (node_id,),
    ):
        credentials[row["credential_uuid"]] = {"user_id": row["user_id"], "name": row["name"] or ""}
    if credentials:
        metadata["_credentials"] = credentials
    return metadata


def _import_json(connection: sqlite3.Connection) -> None:
    areas_path = _areas_file()
    if areas_path.is_file() and connection.execute("SELECT COUNT(*) FROM areas").fetchone()[0] == 0:
        try:
            raw = json.loads(areas_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raw = {}
        if isinstance(raw, dict):
            _write_areas_unlocked(connection, raw)

    users_path = _users_file()
    user_count = connection.execute("SELECT COUNT(*) FROM lock_users").fetchone()[0]
    credential_count = connection.execute("SELECT COUNT(*) FROM lock_credentials").fetchone()[0]
    if users_path.is_file() and user_count == 0 and credential_count == 0:
        try:
            raw = json.loads(users_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raw = {}
        if isinstance(raw, dict):
            for key, value in raw.items():
                try:
                    node_id = int(key)
                except (TypeError, ValueError):
                    continue
                if isinstance(value, dict):
                    _save_users_unlocked(connection, node_id, value)

    activity_path = _activity_file()
    if activity_path.is_file() and connection.execute("SELECT COUNT(*) FROM activity_events").fetchone()[0] == 0:
        try:
            lines = activity_path.read_text(encoding="utf-8").splitlines()
        except OSError:
            lines = []
        for line in lines:
            try:
                item = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(item, dict):
                continue
            kind = item.get("kind") if isinstance(item.get("kind"), str) else ""
            if kind not in VISIBLE_ACTIVITY_KINDS:
                continue
            message = item.get("message")
            node_id = item.get("node_id")
            if not isinstance(message, str) or not message.strip() or not isinstance(node_id, int):
                continue
            user_id = item.get("user_id") if isinstance(item.get("user_id"), int) else None
            connection.execute(
                """
                INSERT INTO activity_events
                    (time, node_id, kind, message, operation_method, user_id, user_name)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    str(item.get("time") or ""),
                    node_id,
                    kind,
                    message[:180],
                    _text(item.get("operation_method"), 40),
                    user_id,
                    _text(item.get("user_name"), 80),
                ),
            )
        _prune_activity(connection)

    connection.execute(
        "INSERT INTO station_meta(key, value) VALUES('json_imported', '1') "
        "ON CONFLICT(key) DO UPDATE SET value='1'"
    )


def _source_backups() -> list[Path]:
    paths = []
    for path in (_areas_file(), _users_file(), _activity_file()):
        backup = path.with_name(path.name + ".before-sqlite")
        if path.exists() and not backup.exists():
            paths.append(path)
    return paths


def _run(function, write: bool = False):
    with _LOCK:
        connection = _connect()
        try:
            _schema(connection)
            connection.execute("BEGIN")
            imported = connection.execute(
                "SELECT value FROM station_meta WHERE key='json_imported'"
            ).fetchone()
            if imported is None:
                _import_json(connection)
            result = function(connection)
            connection.execute("COMMIT")
        except Exception:
            try:
                connection.execute("ROLLBACK")
            except sqlite3.Error:
                pass
            raise
        finally:
            connection.close()
        _protect_files()
        for path in _source_backups():
            try:
                _retire(path)
            except OSError:
                pass
        return result


def ensure_ready() -> None:
    _run(lambda connection: None, write=True)


def read_area_blob() -> dict:
    def read(connection: sqlite3.Connection) -> dict:
        areas = [row["name"] for row in connection.execute("SELECT name FROM areas ORDER BY position, name")]
        default_row = connection.execute(
            "SELECT name FROM areas WHERE is_default=1 ORDER BY position LIMIT 1"
        ).fetchone()
        assignments = {
            row["device_id"]: row["area"]
            for row in connection.execute("SELECT device_id, area FROM area_assignments")
        }
        return {
            "areas": areas,
            "default": default_row["name"] if default_row else "",
            "assignments": assignments,
        }

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def write_area_blob(store: dict) -> None:
    try:
        _run(lambda connection: _write_areas_unlocked(connection, store), write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error


def read_user_metadata(node_id: int) -> dict:
    try:
        return _run(lambda connection: _read_users_unlocked(connection, node_id))
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def save_user_metadata(node_id: int, metadata: dict) -> None:
    try:
        _run(lambda connection: _save_users_unlocked(connection, node_id, metadata), write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error


def delete_node(node_id: int) -> None:
    def remove(connection: sqlite3.Connection) -> None:
        connection.execute("DELETE FROM lock_users WHERE node_id=?", (node_id,))
        connection.execute("DELETE FROM lock_credentials WHERE node_id=?", (node_id,))
        connection.execute("DELETE FROM activity_events WHERE node_id=?", (node_id,))
        connection.execute("DELETE FROM device_cards WHERE node_id=?", (node_id,))

    try:
        _run(remove, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error


def _without_secrets(value):
    if isinstance(value, dict):
        return {key: _without_secrets(item) for key, item in value.items() if key != "pin"}
    if isinstance(value, list):
        return [_without_secrets(item) for item in value]
    return value


def save_device_cards(devices: list[dict], header: dict) -> None:
    def write(connection: sqlite3.Connection) -> None:
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        connection.execute("DELETE FROM device_cards")
        for device in devices:
            node_id = device.get("node_id") if isinstance(device, dict) else None
            if not isinstance(node_id, int):
                continue
            connection.execute(
                "INSERT INTO device_cards(node_id, card_json, updated_at) VALUES(?, ?, ?)",
                (node_id, json.dumps(_without_secrets(device), ensure_ascii=False), now),
            )
        connection.execute(
            """
            INSERT INTO station_meta(key, value) VALUES('zwave_header', ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value
            """,
            (json.dumps(_without_secrets(header), ensure_ascii=False),),
        )

    try:
        _run(write, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error


def update_device_card(node_id: int, fields: dict) -> bool:
    devices, header = read_device_cards()
    found = False
    for device in devices:
        if device.get("node_id") != node_id:
            continue
        device.update(fields)
        found = True
    if found:
        save_device_cards(devices, header)
    return found


def read_device_cards() -> tuple[list[dict], dict]:
    def read(connection: sqlite3.Connection) -> tuple[list[dict], dict]:
        cards = []
        for row in connection.execute("SELECT card_json FROM device_cards ORDER BY node_id"):
            try:
                item = json.loads(row["card_json"])
            except json.JSONDecodeError:
                continue
            if isinstance(item, dict):
                cards.append(item)
        header_row = connection.execute(
            "SELECT value FROM station_meta WHERE key='zwave_header'"
        ).fetchone()
        header = {}
        if header_row:
            try:
                parsed = json.loads(header_row["value"])
            except json.JSONDecodeError:
                parsed = {}
            if isinstance(parsed, dict):
                header = parsed
        return cards, header

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def append_activity(
    node_id: int,
    kind: str,
    message: str,
    operation_method: str = "",
    user_id: int | None = None,
    user_name: str = "",
) -> dict | None:
    if kind not in VISIBLE_ACTIVITY_KINDS or not isinstance(message, str) or not message.strip():
        return None
    if not isinstance(node_id, int):
        return None
    recorded = {
        "time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "node_id": node_id,
        "kind": kind,
        "message": message[:180],
        "operation_method": _text(operation_method, 40),
        "user_name": _text(user_name, 80),
    }

    def insert(connection: sqlite3.Connection) -> None:
        cursor = connection.execute(
            """
            INSERT INTO activity_events
                (time, node_id, kind, message, operation_method, user_id, user_name)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                recorded["time"],
                node_id,
                kind,
                recorded["message"],
                recorded["operation_method"],
                user_id if isinstance(user_id, int) else None,
                recorded["user_name"],
            ),
        )
        recorded["id"] = cursor.lastrowid
        recorded["reviewed"] = False
        _prune_activity(connection)

    try:
        _run(insert, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error
    return recorded



def review_activity(event_ids: list[int]) -> int:
    clean = []
    for event_id in event_ids:
        if isinstance(event_id, int) and event_id > 0 and event_id not in clean:
            clean.append(event_id)
    if not clean:
        return 0

    def write(connection: sqlite3.Connection) -> int:
        placeholders = ",".join("?" for _ in clean)
        cursor = connection.execute(
            f"UPDATE activity_events SET reviewed=1 WHERE reviewed=0 AND id IN ({placeholders})",
            clean,
        )
        return cursor.rowcount

    try:
        return _run(write, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error


def activity_for_node(node_id: int, limit: int = 40) -> list[dict]:
    def read(connection: sqlite3.Connection) -> list[dict]:
        rows = connection.execute(
            """
            SELECT id, time, node_id, kind, message, operation_method, user_id, user_name, reviewed
            FROM activity_events
            WHERE node_id=?
            ORDER BY time DESC, id DESC
            LIMIT ?
            """,
            (node_id, limit),
        ).fetchall()
        return [_activity_row(row, include_node=False) for row in reversed(rows)]

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def recent_activity(node_ids: list[int], limit: int = 100) -> list[dict]:
    clean = [node_id for node_id in node_ids if isinstance(node_id, int)]
    if not clean:
        return []

    def read(connection: sqlite3.Connection) -> list[dict]:
        placeholders = ",".join("?" for _ in clean)
        rows = connection.execute(
            f"""
            SELECT id, time, node_id, kind, message, operation_method, user_id, user_name, reviewed
            FROM activity_events
            WHERE node_id IN ({placeholders})
            ORDER BY time DESC, id DESC
            LIMIT ?
            """,
            (*clean, limit),
        ).fetchall()
        return [_activity_row(row, include_node=True) for row in rows]

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def activity_for_nodes(node_ids: list[int], limit: int = 40) -> list[dict]:
    clean = [node_id for node_id in node_ids if isinstance(node_id, int)]
    if not clean:
        return []

    def read(connection: sqlite3.Connection) -> list[dict]:
        placeholders = ",".join("?" for _ in clean)
        rows = connection.execute(
            f"""
            SELECT id, time, node_id, kind, message, operation_method, user_id, user_name, reviewed
            FROM (
                SELECT id, time, node_id, kind, message, operation_method, user_id, user_name, reviewed,
                       ROW_NUMBER() OVER (
                           PARTITION BY node_id ORDER BY time DESC, id DESC
                       ) AS n
                FROM activity_events
                WHERE node_id IN ({placeholders})
            )
            WHERE n <= ?
            ORDER BY time DESC, id DESC
            """,
            (*clean, limit),
        ).fetchall()
        return [_activity_row(row, include_node=True) for row in rows]

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def vlm_snapshot_dir() -> Path:
    return Path(os.getenv("STATION_VLM_DIR", "/opt/xthings-station/data/vlm"))


def append_vlm_event(
    camera: str,
    entity_id: str,
    behavior: str,
    people: int,
    risk_level: str,
    risk_reason: str,
    snapshot_name: str = "",
) -> dict:
    recorded = {
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "camera": camera,
        "entity_id": entity_id,
        "behavior": behavior,
        "people": people,
        "risk_level": risk_level,
        "risk_reason": risk_reason,
    }

    def insert(connection: sqlite3.Connection) -> None:
        cursor = connection.execute(
            """
            INSERT INTO vlm_events
                (created_at, camera, entity_id, behavior, people, risk_level, risk_reason)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                recorded["created_at"],
                camera,
                entity_id,
                behavior,
                people,
                risk_level,
                risk_reason,
            ),
        )
        recorded["id"] = cursor.lastrowid
        connection.execute(
            """
            INSERT INTO vlm_hour_counts(hour, count) VALUES(?, 1)
            ON CONFLICT(hour) DO UPDATE SET count = count + 1
            """,
            (recorded["created_at"][:13],),
        )
        stale = connection.execute(
            """
            SELECT id FROM vlm_events
            ORDER BY created_at DESC, id DESC
            LIMIT -1 OFFSET 200
            """
        ).fetchall()
        if stale:
            connection.execute(
                "DELETE FROM vlm_events WHERE id IN (%s)" % ",".join("?" for _ in stale),
                [row["id"] for row in stale],
            )
            for row in stale:
                path = vlm_snapshot_dir() / f"{row['id']}.jpg"
                if path.exists():
                    path.unlink()

    try:
        _run(insert, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be written") from error
    if snapshot_name:
        inbox = vlm_snapshot_dir() / "inbox" / snapshot_name
        destination = vlm_snapshot_dir() / f"{recorded['id']}.jpg"
        destination.parent.mkdir(parents=True, exist_ok=True)
        if inbox.is_file():
            os.replace(inbox, destination)
            recorded["snapshot_url"] = f"/api/station/activity/vlm/{recorded['id']}/snapshot"
        else:
            recorded["snapshot_url"] = ""
    else:
        recorded["snapshot_url"] = ""
    return recorded


_INSTANT = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")
_HOUR = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}$")


def event_hour_counts(since: str, until: str) -> dict[str, int]:
    """Hour totals for a local day. Camera counts stay after old snapshots are deleted."""
    if not _INSTANT.match(since) or not _INSTANT.match(until) or since >= until:
        return {}

    def read(connection: sqlite3.Connection) -> dict[str, int]:
        counts: dict[str, int] = {}
        for row in connection.execute(
            "SELECT hour, count FROM vlm_hour_counts WHERE hour >= ? AND hour < ?",
            (since[:13], until[:13]),
        ):
            counts[str(row["hour"])] = int(row["count"])
        for row in connection.execute(
            """
            SELECT substr(time, 1, 13) AS hour, COUNT(*) AS count
            FROM activity_events
            WHERE time >= ? AND time < ?
            GROUP BY substr(time, 1, 13)
            """,
            (since, until),
        ):
            hour = str(row["hour"] or "")
            if not _HOUR.match(hour):
                continue
            counts[hour] = counts.get(hour, 0) + int(row["count"])
        return counts

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def recent_vlm_events(limit: int = 100) -> list[dict]:
    def read(connection: sqlite3.Connection) -> list[dict]:
        rows = connection.execute(
            """
            SELECT id, created_at, camera, entity_id, behavior, people, risk_level, risk_reason
            FROM vlm_events
            ORDER BY created_at DESC, id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
        events = []
        for row in rows:
            snapshot = vlm_snapshot_dir() / f"{row['id']}.jpg"
            events.append(
                {
                    "id": row["id"],
                    "created_at": row["created_at"],
                    "camera": row["camera"],
                    "entity_id": row["entity_id"],
                    "behavior": row["behavior"],
                    "people": row["people"],
                    "risk_level": row["risk_level"],
                    "risk_reason": row["risk_reason"],
                    "snapshot_url": f"/api/station/activity/vlm/{row['id']}/snapshot" if snapshot.is_file() else "",
                }
            )
        return events

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def vlm_snapshot_path(event_id: int) -> Path | None:
    path = vlm_snapshot_dir() / f"{event_id}.jpg"
    return path if path.is_file() else None


_AUTOMATION_ICONS = frozenset({
    "moon", "sun", "clock", "lock", "droplet", "bell", "shield",
    "thermometer", "wind", "house", "siren", "waves",
})
_AUTOMATION_ID = re.compile(r"^[0-9a-fA-F-]{8,64}$")


def _clean_summary(value: object) -> str:
    return _text(value, 160)


def _clean_automation(item: object, position: int) -> dict:
    if not isinstance(item, dict):
        raise ValueError("Each automation must be an object")
    raw_id = str(item.get("id") or "").strip()
    if raw_id and not _AUTOMATION_ID.fullmatch(raw_id):
        raise ValueError("Automation id is invalid")
    name = _text(item.get("name"), 80) or "New automation"
    icon = _text(item.get("icon"), 40)
    if icon not in _AUTOMATION_ICONS:
        icon = "clock"
    state = "active" if item.get("state") == "active" else "paused"
    config = item.get("config") if isinstance(item.get("config"), dict) else {}
    config_json = json.dumps(config, ensure_ascii=False, separators=(",", ":"))
    if len(config_json) > 20_000:
        raise ValueError("Automation is too large")
    return {
        "id": raw_id or str(uuid.uuid4()),
        "position": position,
        "name": name,
        "icon": icon,
        "state": state,
        "config": config,
        "config_json": config_json,
        "trigger": _clean_summary(item.get("trigger")),
        "condition": _clean_summary(item.get("condition")),
        "action": _clean_summary(item.get("action")),
    }


def _automation_public(item: dict) -> dict:
    return {
        "id": item["id"],
        "name": item["name"],
        "icon": item["icon"],
        "state": item["state"],
        "config": item["config"],
        "trigger": item["trigger"],
        "condition": item["condition"],
        "action": item["action"],
    }


def read_automations() -> list[dict]:
    def read(connection: sqlite3.Connection) -> list[dict]:
        rows = connection.execute(
            """
            SELECT id, name, icon, state, config_json, summary_trigger, summary_condition, summary_action
            FROM automations
            ORDER BY position ASC, rowid ASC
            """
        ).fetchall()
        items = []
        for row in rows:
            try:
                config = json.loads(row["config_json"])
            except json.JSONDecodeError:
                config = {}
            if not isinstance(config, dict):
                config = {}
            items.append(
                {
                    "id": row["id"],
                    "name": row["name"],
                    "icon": row["icon"],
                    "state": row["state"],
                    "config": config,
                    "trigger": row["summary_trigger"],
                    "condition": row["summary_condition"],
                    "action": row["summary_action"],
                }
            )
        return items

    try:
        return _run(read)
    except sqlite3.Error as error:
        raise OSError("station database could not be read") from error


def _clock_part(value: object) -> str:
    text = str(value or "").strip()
    return text.zfill(2) if text.isdigit() else ""


def _clock_matches(trigger: dict, moment: datetime) -> bool:
    return _clock_part(trigger.get("hour")) == f"{moment.hour:02d}" and _clock_part(trigger.get("minute")) == f"{moment.minute:02d}"


def _schedule_matches(trigger: dict, moment: datetime) -> bool:
    if not _clock_matches(trigger, moment):
        return False
    days = {part for part in str(trigger.get("week") or "").split(",") if part}
    return str(moment.isoweekday()) in days


def _trigger_matches(trigger: dict, moment: datetime) -> bool | None:
    kind = trigger.get("type")
    if kind == "time":
        return _clock_matches(trigger, moment)
    if kind == "schedule":
        return _schedule_matches(trigger, moment)
    return None


def automation_is_due(rule: dict, moment: datetime) -> bool:
    if rule.get("state") != "active":
        return False
    config = rule.get("config") if isinstance(rule.get("config"), dict) else {}
    triggers = config.get("triggers") if isinstance(config.get("triggers"), list) else []
    if not triggers:
        return False
    results = [_trigger_matches(item, moment) if isinstance(item, dict) else None for item in triggers]
    if config.get("triggerLogic") == "and":
        return all(result is True for result in results)
    return any(result is True for result in results)


def _alarm_active(readings: object) -> bool:
    if not isinstance(readings, list):
        return False
    for reading in readings:
        if not isinstance(reading, dict):
            continue
        label = str(reading.get("label") or "")
        if not re.search(r"alarm type|alarm level|home security|^sensor status$", label, re.I):
            continue
        raw = reading.get("value")
        if raw is None:
            raw = reading.get("state")
        text = str(raw or "").strip()
        if re.search(r"idle|none|clear|^0$", text, re.I):
            continue
        if re.fullmatch(r"-?\d+(?:\.\d+)?", text):
            if float(text) != 0:
                return True
            continue
        if text:
            return True
    return False


def automation_device_states(device: dict) -> set[str]:
    if not isinstance(device, dict):
        return set()
    found: set[str] = set()
    control = device.get("control_type")
    if control == "lock":
        lock = str(device.get("lock_state") or "")
        if lock == "locked":
            found.add("Locked")
        elif lock == "unlocked":
            found.add("Unlocked")
        door = str(device.get("door_status") or "").lower()
        if "open" in door:
            found.add("Open")
        elif door:
            found.add("Closed")
    elif control == "switch":
        if device.get("switch_state") == "on":
            found.add("On")
        elif device.get("switch_state") == "off":
            found.add("Off")
    elif control == "thermostat":
        thermo = device.get("thermostat") if isinstance(device.get("thermostat"), dict) else {}
        mode = thermo.get("mode") if isinstance(thermo.get("mode"), dict) else {}
        operating = thermo.get("operating_state") if isinstance(thermo.get("operating_state"), dict) else {}
        if mode.get("label"):
            found.add(str(mode["label"]))
        if operating.get("label"):
            found.add(str(operating["label"]))
    page = str(device.get("sensor_page") or "")
    leak = ""
    impact = ""
    for item in device.get("log") or []:
        if not isinstance(item, dict):
            continue
        message = str(item.get("message") or "")
        if re.search(r"water leak", message, re.I):
            leak = message
        if re.search(r"impact", message, re.I):
            impact = message
    alarm = _alarm_active(device.get("readings"))
    if page == "water":
        found.add("Clear" if re.search(r"cleared", leak, re.I) or not (leak or alarm) else "Leak")
    elif page == "vibration":
        found.add("Impact" if impact or alarm else "Clear")
    elif page == "motion":
        found.add("Motion" if alarm else "Clear")
    elif page == "glass":
        found.add("Glass break" if alarm else "Clear")
    return found


def automation_reading(device: dict, kind: str) -> float | None:
    if not isinstance(device, dict):
        return None
    thermo = device.get("thermostat") if isinstance(device.get("thermostat"), dict) else {}
    if kind == "temperature":
        temperature = thermo.get("temperature") if isinstance(thermo.get("temperature"), dict) else {}
        if isinstance(temperature.get("value"), (int, float)) and not isinstance(temperature.get("value"), bool):
            return float(temperature["value"])
    if kind == "humidity":
        humidity = thermo.get("humidity") if isinstance(thermo.get("humidity"), dict) else {}
        if isinstance(humidity.get("value"), (int, float)) and not isinstance(humidity.get("value"), bool):
            return float(humidity["value"])
    patterns = {
        "temperature": r"temperature|°c|°f",
        "humidity": r"humidity|%",
        "power": r"watt|\bkw\b|\bw\b|electric|consumption",
    }
    pattern = patterns.get(kind)
    if not pattern:
        return None
    for reading in device.get("readings") or []:
        if not isinstance(reading, dict):
            continue
        blob = f"{reading.get('label') or ''} {reading.get('unit') or ''}"
        if not re.search(pattern, blob, re.I):
            continue
        for key in ("value", "state"):
            raw = reading.get(key)
            if isinstance(raw, (int, float)) and not isinstance(raw, bool):
                return float(raw)
            if isinstance(raw, str):
                match = re.search(r"-?\d+(?:\.\d+)?", raw)
                if match:
                    return float(match.group(0))
    return None


def automation_event_code(entry: dict) -> str:
    if not isinstance(entry, dict):
        return ""
    message = str(entry.get("message") or "")
    kind = str(entry.get("kind") or "")
    if kind == "lock" and re.search(r"manual lock", message, re.I):
        return "manual-lock"
    if kind == "unlock" and re.search(r"manual unlock", message, re.I):
        return "manual-unlock"
    if kind == "lock" and re.search(r"rf lock", message, re.I):
        return "rf-lock"
    if kind == "unlock" and re.search(r"rf unlock", message, re.I):
        return "rf-unlock"
    if re.search(r"impact detected", message, re.I):
        return "impact"
    if re.search(r"water leak detected", message, re.I):
        return "leak"
    if re.search(r"water leak cleared", message, re.I):
        return "leak-clear"
    if re.search(r"turned on", message, re.I):
        return "turned-on"
    if re.search(r"turned off", message, re.I):
        return "turned-off"
    return ""


def set_automation_state(automation_id: str, state: str) -> None:
    if state not in {"active", "paused"}:
        raise ValueError("Automation state is invalid")

    def write(connection: sqlite3.Connection) -> None:
        connection.execute("UPDATE automations SET state = ? WHERE id = ?", (state, automation_id))

    try:
        _run(write, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be updated") from error


def set_automation_variable(name: str, value: str) -> None:
    clean_name = _text(name, 80)
    if not clean_name:
        raise ValueError("Variable name is required")

    def write(connection: sqlite3.Connection) -> None:
        connection.execute(
            """
            INSERT INTO automation_variables(name, value) VALUES (?, ?)
            ON CONFLICT(name) DO UPDATE SET value = excluded.value
            """,
            (clean_name, _text(value, 200)),
        )

    try:
        _run(write, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be updated") from error


def claim_automation_fire(automation_id: str, slot: str) -> bool:
    fired_at = datetime.now().astimezone().isoformat(timespec="seconds")

    def write(connection: sqlite3.Connection) -> bool:
        cutoff = (datetime.now().astimezone() - timedelta(days=3)).isoformat(timespec="seconds")
        connection.execute("DELETE FROM automation_fires WHERE fired_at < ?", (cutoff,))
        cursor = connection.execute(
            """
            INSERT INTO automation_fires(automation_id, slot, fired_at)
            VALUES (?, ?, ?)
            ON CONFLICT(automation_id, slot) DO NOTHING
            """,
            (automation_id, slot, fired_at),
        )
        return cursor.rowcount == 1

    try:
        return _run(write, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be updated") from error


def replace_automations(items: object) -> list[dict]:
    if not isinstance(items, list) or len(items) > 100:
        raise ValueError("automations must be a list of at most 100 rules")
    cleaned = [_clean_automation(item, index) for index, item in enumerate(items)]
    seen = set()
    for item in cleaned:
        if item["id"] in seen:
            raise ValueError("Automation id is duplicated")
        seen.add(item["id"])

    def write(connection: sqlite3.Connection) -> list[dict]:
        connection.execute("DELETE FROM automations")
        connection.executemany(
            """
            INSERT INTO automations (
                id, position, name, icon, state, config_json,
                summary_trigger, summary_condition, summary_action
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    item["id"],
                    item["position"],
                    item["name"],
                    item["icon"],
                    item["state"],
                    item["config_json"],
                    item["trigger"],
                    item["condition"],
                    item["action"],
                )
                for item in cleaned
            ],
        )
        return [_automation_public(item) for item in cleaned]

    try:
        return _run(write, write=True)
    except sqlite3.Error as error:
        raise OSError("station database could not be updated") from error
