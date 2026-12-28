#!/bin/sh
# Run by the service in conf/systemd.
PACKAGE=/var/packages/living-room-control
NODE=/var/packages/Node.js_v22/target/usr/local/bin/node

export NODE_ENV=production
export TZ=Europe/London # the TV gives programme times in local time
export DATA_DIR="$PACKAGE/shares/living-room-control"

if [ ! -d "$DATA_DIR" ]; then
  echo "The living-room-control shared folder is missing. Install the package again to put it back." >&2
  exit 1
fi
exec >> "$DATA_DIR/dashboard.log" 2>&1
if [ ! -x "$NODE" ]; then
  echo "Node.js v22 is missing. Install it from Package Center, then run the dashboard again."
  exit 1
fi
exec "$NODE" "$PACKAGE/target/app/server.mjs" --lan
