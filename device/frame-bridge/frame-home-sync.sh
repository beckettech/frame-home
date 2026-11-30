#!/system/bin/sh
# Frame Home sync (v10): the frame PULLS from the Umbrel app Frame Home (LAN, plain http, GET only via `fota fetch`; opens no port).
# Each pass: 1) settings -> $B/data/settings.json (loopback cgi-bin/data?f=settings; the page validates every field)
#            1b) today -> $B/data/today.json (lane A: calendar, weather, countdowns, notes, grocery; cgi-bin/data?f=today)
#            1c) live -> $B/data/live.json (lane B key as {"k":...}; cgi-bin/data?f=live; 0600, never logged)
#            2) photos (hourly, or right after a `sync` command) -> $B/photos/p-*.jpg, loopback cgi-bin/photo
#            3) commands (fixed allowlist: reload, sync, test-chime; never passed to a shell; each id runs at most once)
#            4) beat: GET /frame/beat?v=&sv=&up=&ota=&health=&kiosk=&wifi=&last= (status without adb; no ip=, no secrets)
#   sh frame-home-sync.sh        loop every FH_TICK s (300; started by start.sh)
#   sh frame-home-sync.sh once   one pass (tests / manual)
# Off unless $B/frame.key exists (mode 600; passed with fota -keyfile, key bytes never on argv). The key is never logged: fota errors may carry the URL, so they're discarded.
# Frame Home unreachable / bad reply -> nothing changes (last good settings + cached photos stay). Only p-/ss-/ic-*.jpg are ever deleted (USB photos untouched).
# Android 6 toybox: no wget/curl, sed ignores -n, no head -c / find -mmin -> pure shell + grep.
# One pass at a time: mkdir lock $S/sync.lock (pid + start time); a dead pid or one older than FH_LOCK_STALE s (5400) is taken over.
B=${BRIDGE_DIR:-/data/local/frame-bridge}; D=$B/photos; S=$B/frame-home; L=$B/logs/frame-home.log; OTA_ST=${OTA_DIR:-$B/ota}/state
URL=${FH_URL:-http://127.0.0.1:8706}; HOSTS=${FH_HOSTS-127.0.0.1:8706}; TICK=${FH_TICK:-300}; PHOTO_EVERY=${FH_PHOTO_EVERY:-3600}; MAXN=60
MAXDEL=${FH_MAXDEL:-20}; STALE=${FH_LOCK_STALE:-5400}; LK=$S/sync.lock
# KIOSK is your Android kiosk package; reload uses $KIOSK/.MainActivity. Leave empty until you set one.
FOTA=${FOTA:-$B/ota/fota}; AM=${AM:-am}; KIOSK=${KIOSK:-}; START_URL=http://127.0.0.1:8081/index.html
log() { mkdir -p "${L%/*}"; [ -f "$L" ] && [ "$(wc -c < "$L")" -gt 65536 ] && mv -f "$L" "$L.1"; echo "$(date '+%F %T') $*" >> "$L"; }
# max path extra-query out [timeout s, 60]. -hosts is required; empty HOSTS fails closed without a fetch.
# No retry when fota exits 2 (the v8 "retry without -hosts" path is gone). Key is -keyfile, never on argv.
# Stderr discarded: fota may put k= on the URL internally.
get() {
  if [ -z "$HOSTS" ]; then rc=3; return 3; fi
  q=$3
  case "$q" in
    \&*) u="$URL$2?${q#\&}" ;;
    '')  u="$URL$2" ;;
    *)   u="$URL$2?$q" ;;
  esac
  "$FOTA" fetch -allow-http -hosts "$HOSTS" -keyfile "$B/frame.key" -timeout "${5:-60}" -max "$1" "$u" "$4" >/dev/null 2>&1
  rc=$?
  return $rc
}
num() { v=$(cat "$1" 2>/dev/null); case "$v" in ''|*[!0-9]*) echo "${2:-0}";; *) echo "$v";; esac; }
ok_name() { case "$1" in p-*.jpg) m=${1#p-};; ss-*.jpg) m=${1#ss-};; *) return 1;; esac; m=${m%.jpg}; [ ${#m} -ge 1 ] && [ ${#m} -le 64 ] || return 1
  case "$m" in *[!A-Za-z0-9-]*) return 1;; esac; }

settings() {  # <= 8 KB (fota -max), must start with '{'; settings.json only ever holds a good reply; the one before is kept as settings.prev.json
  N=$S/settings.new; rm -f "$N"
  get 8192 /frame/settings.json "" "$N" || { log "settings fetch failed rc=$rc (last good kept)"; rm -f "$N"; return 1; }
  IFS= read -r c < "$N"; case "$c" in '{'*) ;; *) log "settings reply is not JSON (last good kept)"; rm -f "$N"; return 1;; esac
  mkdir -p "$B/data"; F=$B/data/settings.json
  if [ -f "$F" ] && [ "$(cat "$F")" = "$(cat "$N")" ]; then rm -f "$N"; return 0; fi
  [ -f "$F" ] && cp -f "$F" "$B/data/settings.prev.json"; mv -f "$N" "$F"; chmod 644 "$F"; log "settings updated"
}

today() {  # <= 64 KB, must start with {"v":1 (the page checks v === 1 too); a bad reply keeps the last good copy
  N=$S/today.new; rm -f "$N"
  get 65536 /frame/today.json "" "$N" || { log "today fetch failed rc=$rc (last good kept)"; rm -f "$N"; return 1; }
  IFS= read -r c < "$N"; case "$c" in '{"v":1'*) ;; *) log "today reply is not v1 JSON (last good kept)"; rm -f "$N"; return 1;; esac
  mkdir -p "$B/data"; F=$B/data/today.json
  if [ -f "$F" ] && [ "$(cat "$F")" = "$(cat "$N")" ]; then rm -f "$N"; return 0; fi
  mv -f "$N" "$F"; chmod 644 "$F"
}

live() {  # <= 8 KB, 15 s; exactly one line, no NUL, {"k":"<16+ of A-Za-z0-9_->"} (Frame Home /frame/live.json, json.dumps: {"k": "..."}); 0600; never logged
  N=$S/live.new; rm -f "$N"
  get 8192 /frame/live.json "" "$N" 15 || { log "live fetch failed rc=$rc (last good kept)"; rm -f "$N"; return 1; }
  IFS= read -r c < "$N"; k=
  case "$c" in '{"k":"'*'"}'|'{"k": "'*'"}') k=${c#*:}; k=${k# }; k=${k#\"}; k=${k%\"\}};; esac
  case "$k" in *[!A-Za-z0-9_-]*) k=;; esac
  n=$(wc -c < "$N"); n=$((n)); t=$(cat "$N"; echo .); t=${t%.}  # the shell drops a NUL in read and $(cat): every byte must survive
  if [ ${#k} -lt 16 ] || [ "$(cat "$N")" != "$c" ] || [ "$n" -ne ${#t} ]; then log "live reply is not key JSON (last good kept)"; rm -f "$N"; return 1; fi
  mkdir -p "$B/data"; F=$B/data/live.json
  if [ -f "$F" ] && [ "$(cat "$F")" = "$c" ]; then rm -f "$N"
  else mv -f "$N" "$F" || { rm -f "$N"; log "live write failed (last good kept)"; return 1; }; fi
  chmod 600 "$F"  # every pass: an older 644 copy is tightened too
}

unlisted() {  # run $1 on each cached p-/ss-/ic-*.jpg not in $W (ic- = names from the pre-Frame-Home draft); grep 2 (list unreadable) never counts
  for p in "$D"/p-*.jpg "$D"/ss-*.jpg "$D"/ic-*.jpg; do [ -e "$p" ] || continue; grep -qxF "${p##*/}" "$W"; [ $? = 1 ] && $1 "$p"; done; return 0; }
cnt() { del=$((del + 1)); }
photos() {
  mkdir -p "$D"; N=$D/.list.new.$$; W=$D/.list.ok.$$; rm -f "$N" "$W"
  get 65536 /photos/list "" "$N" || { log "photo list fetch failed rc=$rc (cache kept)"; rm -f "$N"; return 1; }
  n=0 np=0 ns=0   # up to 60 of each kind (p- widget, ss- screensaver), in list order (newest first)
  while IFS= read -r l || [ -n "$l" ]; do
    l=${l%"$(printf '\r')"}; ok_name "$l" || continue
    case "$l" in p-*) [ $np -lt $MAXN ] || continue; np=$((np + 1));; *) [ $ns -lt $MAXN ] || continue; ns=$((ns + 1));; esac
    n=$((n + 1)); echo "$l" >> "$W"
  done < "$N"
  rm -f "$N"
  # fota rejects an empty body, so "0 valid names" means a bad reply: keep the cache. shortcut: an emptied album never clears the frame.
  [ $n -gt 0 ] || { log "photo list had no valid names (cache kept)"; rm -f "$W"; return 1; }
  got=0 bad=0
  while read -r f; do
    [ -s "$D/$f" ] && continue
    if get 1048576 "/photos/$f" "" "$D/$f"; then got=$((got + 1)); else bad=$((bad + 1)); rm -f "$D/$f" "$D/$f.part"; fi
  done < "$W"
  del=0; unlisted cnt
  # shortcut: more than MAXDEL unlisted at once looks like a short list, so none go; an album cut by more than that stays cached.
  if [ $del -gt "$MAXDEL" ]; then log "photos: $del unlisted > $MAXDEL, none removed (short list?)"; del=0; else unlisted "rm -f"; fi
  rm -f "$W"; date +%s > "$S/photos-at"; log "photos ok: $np p + $ns ss listed, $got new, $bad failed, $del removed"
}
photos_due() { t=$(num "$S/photos-at"); a=$(( $(date +%s) - t )); [ "$a" -lt 0 ] || [ "$a" -ge "$PHOTO_EVERY" ]; }

ota_busy() { [ -d "${OTA_DIR:-$B/ota}/lock" ] && kill -0 "$(cat "${OTA_DIR:-$B/ota}/lock/pid" 2>/dev/null)" 2>/dev/null; }
commands() {  # "<id> <cmd>" lines. Only ids above last-cmd run; first contact adopts the newest id without running old ones.
  N=$S/cmds.new; rm -f "$N"
  get 4096 /frame/commands "" "$N" || { rm -f "$N"; return 1; }   # no commands = 200 with a blank line (fota rejects an empty body)
  first=; [ -f "$S/last-cmd" ] || first=1; last=$(num "$S/last-cmd")
  while read -r id cmd rest || [ -n "$id" ]; do
    case "$id" in ''|*[!0-9]*) continue;; esac; [ ${#id} -le 12 ] || continue; [ "$id" -gt "$last" ] || continue
    last=$id; echo "$last" > "$S/last-cmd"
    [ -n "$first" ] && continue
    cmd=${cmd%"$(printf '\r')"}
    case "$cmd" in
      reload) if ota_busy; then log "cmd $id reload skipped (OTA busy)"; elif [ -z "$KIOSK" ]; then log "cmd $id reload skipped (set KIOSK)"; else
                "$AM" start -a android.intent.action.VIEW -d "$START_URL?fh=$(date +%s)" -n $KIOSK/.MainActivity >/dev/null 2>&1; log "cmd $id reload"; fi;;
      sync) SYNC_NOW=1; log "cmd $id sync";;
      test-chime) mkdir -p "$B/data"; printf '{"id":%s,"t":%s}\n' "$id" "$(date +%s)" > "$B/data/chime.json"; log "cmd $id test-chime";;
      *) log "cmd $id ignored (not allowed)";;
    esac
  done < "$N"
  [ -n "$first" ] && echo "$last" > "$S/last-cmd"
  rm -f "$N"
}

beat() {  # every value is digits/dots/[a-z-] only, so nothing can reach the URL unescaped
  v=$(num "$OTA_ST/version"); sv=$(num "$OTA_ST/scripts_version")
  up=$(cat /proc/uptime 2>/dev/null); up=${up%%.*}; case "$up" in ''|*[!0-9]*) up=0;; esac
  o=$(cat "$OTA_ST/last_result" 2>/dev/null); o=${o#* }; case "$o" in *[!a-z-]*) o=;; esac; [ ${#o} -le 24 ] || o=
  health=; kiosk=; wifi=
  _sj=${WD_DIR:-$B/wd}/status.json
  if [ -f "$_sj" ]; then
    # toybox sed -n is unreliable; pull JSON string values with parameter expansion only
    _l=$(cat "$_sj" 2>/dev/null)
    _r=${_l#*\"usb_free\":\"}
    [ "$_r" = "$_l" ] || { _uf=${_r%%\"*}; case "$_uf" in ok) health=ok;; attention*) health=attention;; esac; }
    _r=${_l#*\"kiosk\":\"}
    [ "$_r" = "$_l" ] || kiosk=${_r%%\"*}
    _r=${_l#*\"wifi\":\"}
    [ "$_r" = "$_l" ] || wifi=${_r%%\"*}
    case "$kiosk" in *[!a-z-]*|'') kiosk=;; esac
    case "$wifi" in *[!a-z-]*|'') wifi=;; esac
  fi
  get 256 /frame/beat "&v=$v&sv=$sv&up=$up&ota=$o&health=$health&kiosk=$kiosk&wifi=$wifi&last=$(num "$S/last-cmd")" "$S/beat.out"; rm -f "$S/beat.out"
}

lock() {
  mkdir "$LK" 2>/dev/null || {
    [ -f "$LK/at" ] || { date +%s > "$LK/at"; return 1; }   # holder died before writing at: start its clock now
    t=$(num "$LK/at"); a=$(( $(date +%s) - t )); pid=$(num "$LK/pid")
    # /proc, not kill -0: a root loop's pid is not signalable from the adb shell user, and that must not look dead
    if [ "$a" -lt 0 ] || [ "$a" -ge "$STALE" ] || { [ -f "$LK/pid" ] && [ ! -d "/proc/$pid" ]; }; then
      log "stale sync lock (pid $pid, ${a}s) taken over"; rm -rf "$LK"; mkdir "$LK" 2>/dev/null || return 1
    else return 1; fi; }
  echo $$ > "$LK/pid"; date +%s > "$LK/at"
}
once() {
  K=; [ -f "$B/frame.key" ] && read -r K < "$B/frame.key"
  case "$K" in ''|*[!A-Za-z0-9_-]*) return 0;; esac   # no/odd key: feature off, silent
  mkdir -p "$S"; SYNC_NOW=
  lock || { log "sync skipped: another pass holds the lock"; return 0; }
  settings
  today
  live
  photos_due && photos
  commands; [ -n "$SYNC_NOW" ] && photos   # `sync` command: photos again right away
  beat; rm -rf "$LK"; return 0
}
[ "$1" = once ] && { once; exit $?; }
while :; do once; sleep "$TICK"; done
