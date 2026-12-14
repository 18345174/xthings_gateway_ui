# Agent Constraints

## Environment Topology

- `ssh 175` is the code/build machine. Its current address is `10.10.50.47`.
- The Station source tree is `/home/xu/xthings-station/` on `ssh 175`.
- The local Mac is the ESP32-S3 / ESP32-H2 development environment. Build and flash S3/H2 firmware from the Mac project checkout.
- The currently running Station device is `10.0.130.206` (`firefly`). Its IP changed after a power-cycle reboot.
- `10.0.130.154` is the old Station address. Do not use it for current Station API, UI, or ADB operations.

## Current Station Runtime

- Station API: `http://10.0.130.206:4180`
- Station UI deployment directory: `/opt/xthings-station/station-ui/`
- Station API deployment: `/opt/xthings-station/station-api.py`
- Z-Wave JS Server: `127.0.0.1:3000` on the Station device
- Home Assistant Core: `127.0.0.1:8123` on the Station device
- ADB target: `adb -s 10.0.130.206:5555`

## Required Workflow

1. Edit and build Station source on `ssh 175`; deploy UI/API changes to `10.0.130.206` only after checking the target IP.
2. Verify the live Station API at `10.0.130.206:4180` after deployment.
3. Use the live API and Z-Wave device reports as the source of truth. Do not add demo devices or simulated device state to the production UI.
4. The current physical Z-Wave lock is controller-assigned Node 8. Never hardcode a node ID as a permanent identity; always use the node ID from the live device summary/detail API.
5. For ESP32-S3/H2 work, use the Mac checkout and the project build/flash scripts. Do not treat `ssh 175` as the firmware runtime device.
6. Do not use the old address `10.0.130.154` unless explicitly investigating historical deployment artifacts.

## Data Integrity

- Device names, Node IDs, lock state, battery, manufacturer/product IDs, users, fingerprints, and logs must come from live Station/Z-Wave data.
- Never expose PINs, fingerprint templates, UUIDs, DSK, network keys, or S0/S2 keys in UI or logs.
- Z-Wave removal must use the real exclusion flow and must only be reported successful after the controller reports the node removed.
