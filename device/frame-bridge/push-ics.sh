#!/bin/sh
# HOST side FALLBACK when the frame cannot fetch https itself (no validating TLS client / missing CA roots):
# download on your computer (validated TLS) and push the file; the CGI serves it exactly like a fetched one.
#   ./push-ics.sh <adb-serial>      (reads the same local calendars.conf; run from cron/launchd every 15-30 min if you like)
set -e; S=${1:?adb serial}; B=/data/local/frame-bridge; D=$(dirname "$0"); i=0
grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$D/calendars.conf" | tr -d '\r' | while read -r url; do
  case "$url" in webcal://*) url="https://${url#webcal://}";; esac
  curl -sSfL --max-time 30 -o "/tmp/frame-cal-$i.ics" "$url"
  grep -q BEGIN:VCALENDAR "/tmp/frame-cal-$i.ics"
  adb -s "$S" push "/tmp/frame-cal-$i.ics" "/data/local/tmp/$i.ics" >/dev/null
  adb -s "$S" shell "su -c 'cp /data/local/tmp/$i.ics $B/ics/$i.ics && date +%s > $B/ics/$i.ok && rm /data/local/tmp/$i.ics'"
  rm -f "/tmp/frame-cal-$i.ics"; i=$((i+1))
done
