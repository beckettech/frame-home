#!/bin/sh
# HOST side helper (you run it; nothing runs automatically): pushes the bridge scripts to a frame you choose.
#   ./install.sh <adb-serial-or-ip:5555>
# Never overwrites calendars.conf on the frame (use push-calendars.sh for that).
set -e; S=${1:?adb serial}; B=/data/local/frame-bridge; D=$(dirname "$0")
adb -s "$S" shell "su -c 'mkdir -p $B/www/cgi-bin $B/ics $B/data $B/photos $B/notes-www/cgi-bin'"
adb -s "$S" push "$D/frame-lux.sh" "$D/ics-fetch.sh" "$D/ics-refresh.sh" "$D/start.sh" "$D/httpd.conf" /data/local/tmp/
adb -s "$S" push "$D/cgi-bin/lux" "$D/cgi-bin/screen" "$D/cgi-bin/ics" "$D/cgi-bin/data" "$D/cgi-bin/weather" "$D/cgi-bin/lightning" "$D/cgi-bin/photo" "$D/cgi-bin/wifi" /data/local/tmp/
adb -s "$S" push "$D/notes-www/index.html" /data/local/tmp/notes-index.html
adb -s "$S" push "$D/notes-www/cgi-bin/note" "$D/notes-firewall.sh" /data/local/tmp/
adb -s "$S" shell "su -c 'cd /data/local/tmp && cp notes-index.html $B/notes-www/index.html && cp note $B/notes-www/cgi-bin/ && cp notes-firewall.sh $B/ && chmod 755 $B/notes-www/cgi-bin/note'"   # firewall script is copied, NOT run
adb -s "$S" shell "su -c 'cd /data/local/tmp && cp frame-lux.sh ics-fetch.sh ics-refresh.sh start.sh httpd.conf $B/ && cp lux screen ics data weather lightning photo wifi $B/www/cgi-bin/ && sh $B/start.sh'"
