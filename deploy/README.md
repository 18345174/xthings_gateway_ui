# Xthings Station RK3588 POC

This directory contains the deployment assets used on the RK3588 POC.

## Runtime layout

```text
/opt/xthings-station/
├── compose.yaml
├── data/
│   ├── matter/
│   └── zwave/
├── matter/
├── secrets/
├── station-api.py
├── station-ui/
└── station-api-venv/
```

## Services

- Home Assistant Core: existing Docker container on port `8123`.
- Station UI/API: `station-api.service` on port `4180`.
- Matter.js controller: `matter-js.service`, WebSocket bound to loopback `5580`.
- Z-Wave JS UI: Docker Compose service on ports `8091` and `3000`.

Z-Wave device inclusion requires a USB Z-Wave controller. The POC service is
ready without one, but commissioning is blocked until an adapter appears at
`/dev/ttyACM*` or `/dev/ttyUSB*`.

## Z-Wave controller

The RK3588 POC controller identifies as a Silicon Labs EFR32ZG23 / ZGM230S
development board with an onboard J-Link adapter. The Z-Wave serial interface
is `/dev/ttyACM0`; the Compose service uses the stable by-id path:

```text
/dev/serial/by-id/usb-Silicon_Labs_J-Link_Pro_OB_000440337342-if00
```

Docker requires the explicit `/dev/ttyACM0` device mapping in addition to the
`/dev` mount. The Z-Wave JS Server listens on `127.0.0.1:3000`; Z-Wave JS UI is
available on port `8091`.

Do not replace security keys when a network already contains secure devices.
The controller firmware does not store the host-side S0/S2 keys. Use the
original keys to recover existing nodes, or exclude and re-include a device to
join it under a newly generated key set.

The current USA Long Range network caches eight end nodes. Nodes `003` and
`007` respond to probes; the remaining nodes were asleep or unreachable during
the POC check. Station lists every paired node in Devices and marks secure
nodes whose application controls are unavailable until the original S2 key is
restored. A responding node can be identified from its generic device class,
but Station will not expose write controls before the secure command classes
can actually be read.

