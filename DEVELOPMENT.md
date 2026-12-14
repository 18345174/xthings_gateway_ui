# Xthings Station Development Notes

## Z-Wave Credential Event Parsing

The Station Z-Wave backend must treat Z-Wave JS Driver output as the protocol source of truth. Do not infer event parameters from the event name or from a one-byte keypad value without checking the raw Driver report.

For the lock (node 6), a User Credential notification can arrive as an Access Control `Credential unlock/close operation` event (`0x24`). The event parameter payload is six bytes:

```text
User ID (2 bytes, big-endian) | Operation (1 byte) | Credential Type (1 byte) | Credential Slot (2 bytes, big-endian)
00 01                         | 01                | 01                    | 00 01
```

The example above means User ID 1, PIN Code credential type, slot 1. Parse the two-byte User ID directly. Do not treat the payload as only an `unlock_id`, do not assume it is a UUID, and do not substitute a configured user merely because only one user exists.

When the User ID cannot be verified from the report, keep the event log and display the user as unknown (`—`). Never manufacture an audit identity. User names may only be resolved from the verified numeric User ID in Station metadata.

## Event Retention

Station must retain every node event received from Z-Wave JS/HA. Access Control events may be classified as lock, unlock, or device event, but unknown or non-Access-Control events must not be silently filtered. User correlation failure must never discard the underlying lock event.

## Diagnostics and Secrets

Temporary diagnostics may record safe protocol metadata such as node ID, event name, CC ID, notification type, event code, and field names/types. Never write PINs, credential values, UUID contents, DSKs, network keys, S0/S2 keys, or raw credential parameter bytes to diagnostic files or UI logs.

## Serial Driver Logging

The systemd Z-Wave JS Server runs without a TTY. To see Driver and serial logs in `journalctl`, `/var/lib/zwave-js-server/options.js` must use:

```js
logConfig: {
  enabled: true,
  level: "debug",
  forceConsole: true,
  logToFile: false
}
```

Then use:

```bash
journalctl -u zwave-js-server.service -f -o cat
```

`SERVER Client disconnected` refers to a short-lived WebSocket client (for example, Station polling), not a serial or lock disconnect. A real Driver/serial restart includes messages such as `stopping driver`, `serial port closed`, or `starting driver`.

## Verification Checklist

Before changing event parsing:

1. Capture the raw Z-Wave JS Driver event at debug level.
2. Confirm the CC, event code, and parameter byte layout.
3. Add a parser test or a safe fixture for the exact payload.
4. Verify the resulting `user_id` and `user_name` in the device log and API response.
5. Verify the frontend displays the API value without inventing a fallback.
