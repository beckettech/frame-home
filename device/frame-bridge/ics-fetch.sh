#!/system/bin/sh
# Fetch calendar number $1 (0-based line in calendars.conf) into $B/ics/$1.ics. Run as root.
# SECURITY: the URL is a secret. It is never printed or logged. Plain http:// is refused unless it is loopback
# or ALLOW_PLAINTEXT=1 (not recommended: anyone on the path could read the secret link and inject events).
# TLS NOTE: curl (if present) and the static `fota fetch` (Go TLS + $B/ota/cacert.pem) validate certificates. See docs/CALENDAR.md.
# Android 6 has no wget/curl and toybox `head -c` fails, so the fallback is fota and the check is a plain grep.
B=${BRIDGE_DIR:-/data/local/frame-bridge}; CONF=$B/calendars.conf; DIR=$B/ics; i=$1
case "$i" in ''|*[!0-9]*) echo "usage: ics-fetch.sh <index>" >&2; exit 2;; esac
while :; do case "$i" in 0?*) i=${i#0};; *) break;; esac; done   # "01" -> 1 (files and lock use the plain number)
mkdir -p "$DIR"
# toybox sed ignores -n: pick line i (skipping blank and # lines) and trim space/tab/CR in pure shell
W=" $(printf '\t\r')"; k=0; url=
while IFS= read -r l || [ -n "$l" ]; do
  l=${l#"${l%%[!$W]*}"}; l=${l%"${l##*[!$W]}"}
  case "$l" in ''|'#'*) continue;; esac
  [ "$k" = "$i" ] && { url=$l; break; }; k=$((k+1))
done 2>/dev/null < "$CONF"
[ -n "$url" ] || { echo "no calendar $i in calendars.conf" >&2; exit 4; }
case "$url" in webcal://*) url="https://${url#webcal://}";; esac
case "$url" in
  https://*) ;;
  http://127.0.0.1[:/]*|http://localhost[:/]*) ;;
  http://*) [ "$ALLOW_PLAINTEXT" = 1 ] || { echo "plain http refused (set ALLOW_PLAINTEXT=1 to override)" >&2; exit 3; };;
  *) echo "unsupported URL scheme" >&2; exit 2;;
esac
# one fetch at a time per calendar; a stale lock (>2 min, unknown or future age: no RTC) is removed even if not empty
if ! mkdir "$DIR/$i.lock" 2>/dev/null; then
  a=$(m=$(stat -c %Y "$DIR/$i.lock" 2>/dev/null) && echo $(( $(date +%s) - m )))  # lock age in s (toybox find has no mtime test)
  { [ -z "$a" ] || [ "$a" -lt 0 ] || [ "$a" -gt 120 ]; } && rm -rf "$DIR/$i.lock"
  mkdir "$DIR/$i.lock" 2>/dev/null || exit 5
fi
trap 'rmdir "$DIR/$i.lock" 2>/dev/null; rm -f "$DIR/$i.tmp"' EXIT
FETCH=${FETCH_CMD:-}
if [ -n "$FETCH" ]; then $FETCH "$url" > "$DIR/$i.tmp" 2>/dev/null
elif command -v curl >/dev/null 2>&1; then curl -sSL --max-time 30 -o "$DIR/$i.tmp" "$url" 2>/dev/null
else
  if [ -z "$OTA_DNS" ] && command -v getprop >/dev/null 2>&1; then  # no /etc/resolv.conf on Android (as ota-update.sh)
    for _p in net.dns3 net.dns4 net.dns1 net.dns2; do _v=$(getprop $_p); [ -n "$_v" ] && OTA_DNS="${OTA_DNS:+$OTA_DNS,}$_v"; done
  fi
  OTA_DNS=${OTA_DNS:-1.1.1.1} "$B/ota/fota" fetch -ca "$B/ota/cacert.pem" -timeout 30 "$url" "$DIR/$i.tmp" >/dev/null 2>&1; fi
rc=$?
b=$(grep -n 'BEGIN:VCALENDAR' "$DIR/$i.tmp" 2>/dev/null); e=$(grep -n 'END:VCALENDAR' "$DIR/$i.tmp" 2>/dev/null); e=${e##*"
"}  # first BEGIN, last END line numbers
if [ $rc -eq 0 ] && [ -n "$b" ] && [ -n "$e" ] && [ "${b%%:*}" -lt "${e%%:*}" ]; then  # complete file only: BEGIN before END
  mv "$DIR/$i.tmp" "$DIR/$i.ics"; date +%s > "$DIR/$i.ok"; exit 0
fi
echo "fetch failed (rc=$rc)" >&2; date +%s > "$DIR/$i.err"; exit 1
