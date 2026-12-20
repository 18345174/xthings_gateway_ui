#!/usr/bin/env bash
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "This installer must run as root." >&2
  exit 1
fi

script_dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ha_python="${HA_PYTHON:-/opt/homeassistant/venv/bin/python}"
requirements_file="${ONVIF_REQUIREMENTS_FILE:-${script_dir}/homeassistant-onvif-requirements.txt}"

if [[ ! -x "${ha_python}" ]]; then
  echo "Home Assistant Python not found: ${ha_python}" >&2
  exit 1
fi

if [[ ! -f "${requirements_file}" ]]; then
  echo "ONVIF requirements file not found: ${requirements_file}" >&2
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  if ! command -v apt-get >/dev/null 2>&1; then
    echo "ffmpeg is missing and apt-get is unavailable." >&2
    exit 1
  fi
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y --no-install-recommends ffmpeg
fi

"${ha_python}" -m pip install \
  --disable-pip-version-check \
  --no-input \
  --requirement "${requirements_file}"

"${ha_python}" - <<'PY'
import lxml.etree
import onvif
import onvif_parsers
import wsdiscovery

print("Home Assistant ONVIF dependencies are importable.")
PY

ffmpeg -version >/dev/null
