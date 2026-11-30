#!/bin/sh
# HOST side helper (you run it): copy YOUR local calendars.conf (kept out of git) to the frame, then refresh now.
#   cp calendars.conf.example calendars.conf ; edit it in your editor ; ./push-calendars.sh <adb-serial>
set -e; S=${1:?adb serial}; B=/data/local/frame-bridge; D=$(dirname "$0")
[ -f "$D/calendars.conf" ] || { echo "create $D/calendars.conf first (see calendars.conf.example)"; exit 1; }
adb -s "$S" push "$D/calendars.conf" /data/local/tmp/calendars.conf >/dev/null
adb -s "$S" shell "su -c 'cp /data/local/tmp/calendars.conf $B/calendars.conf && chmod 600 $B/calendars.conf && rm -f /data/local/tmp/calendars.conf && rm -f $B/ics/*.ics $B/ics/*.ok $B/ics/*.err && pkill -f ics-refresh.sh; nohup sh $B/ics-refresh.sh >/dev/null 2>&1 &'"
echo "pushed. Check: adb -s $S shell 'su -c \"ls -l $B/ics\"'"
