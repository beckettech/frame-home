#!/bin/sh
# HOST side helper (you run it): push a JSON feed to the frame. The dashboard picks it up on its next refresh (~5 min or reload).
#   ./push-data.sh <adb-serial> recipes ./my-recipes.json      (a JSON recipe or package list)
#   ./push-data.sh <adb-serial> packages ./packages.json
#   ./push-data.sh <adb-serial> countdowns ./countdowns.json
#   ./push-data.sh <adb-serial> recipes --remove                (delete the feed)
set -e; S=${1:?adb serial}; N=${2:?recipes|packages}; F=${3:?file or --remove}; B=/data/local/frame-bridge
case "$N" in recipes|packages|countdowns) ;; *) echo "name must be recipes, packages or countdowns"; exit 1;; esac
if [ "$F" = "--remove" ]; then adb -s "$S" shell "su -c 'rm -f $B/data/$N.json'"; exit 0; fi
python3 -c "import json,sys; json.load(open(sys.argv[1]))" "$F" || { echo "not valid JSON"; exit 1; }
adb -s "$S" shell "su -c 'mkdir -p $B/data'"
adb -s "$S" push "$F" "/data/local/tmp/$N.json" >/dev/null
adb -s "$S" shell "su -c 'cp /data/local/tmp/$N.json $B/data/$N.json && rm /data/local/tmp/$N.json && chmod 644 $B/data/$N.json'"
echo "pushed $N"
