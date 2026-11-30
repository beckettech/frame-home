#!/system/bin/sh
# Root loop: refresh every calendar in calendars.conf every 15 minutes (900 s). Started by start.sh.
B=${BRIDGE_DIR:-/data/local/frame-bridge}; EVERY=${EVERY:-900}
while true; do
  n=$(grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$B/calendars.conf" 2>/dev/null | wc -l)
  i=0; while [ "$i" -lt "$n" ]; do sh "$B/ics-fetch.sh" "$i" >/dev/null 2>&1; i=$((i+1)); done
  sleep "$EVERY"
done
