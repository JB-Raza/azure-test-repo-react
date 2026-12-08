#!/bin/sh
set -eu

escape_js() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

REGION_VAL="${REGION_NAME:-Local}"
VM_VAL="${VM_NAME:-Dev-VM}"

SAFE_REGION="$(escape_js "$REGION_VAL")"
SAFE_VM="$(escape_js "$VM_VAL")"

cat <<EOF > /usr/share/nginx/html/runtime-config.js
window.__APP_CONFIG__ = {
  REGION_NAME: "${SAFE_REGION}",
  VM_NAME: "${SAFE_VM}"
};
EOF

exec "$@"
