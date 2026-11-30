#!/system/bin/sh
# Root loop: read the ambient light sensor (LTR-C216R) and write lux to $OUT every $EVERY seconds.
# Run as root on the frame:  nohup sh /data/local/frame-bridge/frame-lux.sh >/dev/null 2>&1 &
# UNTESTED ON HARDWARE. Sensor discovery order: LUX_FILE override, IIO sysfs, dumpsys sensorservice.
B=${BRIDGE_DIR:-/data/local/frame-bridge}
OUT=${OUT:-$B/lux}
EVERY=${EVERY:-3}
LUX_FILE=${LUX_FILE:-}        # force a sysfs file that holds lux, if you know the path
LUX_NAME=${LUX_NAME:-light|ltr|als|lux|illum}   # regex matched against sensor names in dumpsys

read_iio() {
  for d in /sys/bus/iio/devices/iio:device*; do
    for f in in_illuminance_input in_illuminance_raw in_illuminance0_raw in_intensity_both_raw; do
      [ -r "$d/$f" ] || continue
      v=$(cat "$d/$f" 2>/dev/null); [ -n "$v" ] || continue
      echo "$v"; return 0
    done
  done; return 1
}
# Android 6 "Recent Sensor events" block:   NAME: last N events\n\t 1 (ts=..., wall=...) 123.00, 0.00, 0.00,
parse_dumpsys() {  # $1 = egrep regex for the sensor name; prints first value of its newest event
  name=""
  while IFS= read -r line; do
    case "$line" in
      *": last "*" events"*) name="$line";;
      *"1 (ts="*) if [ -n "$name" ] && echo "$name" | grep -iqE "$1"; then
          v=${line#*) }; v=${v%%,*}; v=${v%% *}; echo "$v"; return 0
        fi; name="";;
    esac
  done; return 1
}
read_dumpsys() { dumpsys sensorservice 2>/dev/null | parse_dumpsys "$LUX_NAME"; }

mkdir -p "$B"
[ "$1" = "--once" ] && ONCE=1
while true; do
  v=""
  [ -n "$LUX_FILE" ] && v=$(cat "$LUX_FILE" 2>/dev/null)
  [ -z "$v" ] && v=$(read_iio)
  [ -z "$v" ] && v=$(read_dumpsys)
  case "$v" in ''|*[!0-9.]*) ;; *) echo "$v $(date +%s)" > "$OUT.tmp" && mv "$OUT.tmp" "$OUT";; esac
  [ -n "$ONCE" ] && { cat "$OUT" 2>/dev/null || echo "no reading"; exit 0; }
  sleep "$EVERY"
done
