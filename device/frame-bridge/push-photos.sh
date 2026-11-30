#!/bin/sh
# HOST side (you run it): copy photos to the frame's photo folder. Only jpg/jpeg/png/webp/gif with simple names (letters, digits . _ -) are served.
#   ./push-photos.sh <adb-serial> ./some/folder-or-files...      ./push-photos.sh <adb-serial> --clear
# Tip: resize first (about 1280 px on the long edge) so the frame's little A33 loads them quickly:  mogrify -resize 1280x1280\> *.jpg
set -e; S=${1:?adb serial}; shift; B=/data/local/frame-bridge
adb -s "$S" shell "su -c 'mkdir -p $B/photos'"
if [ "$1" = "--clear" ]; then adb -s "$S" shell "su -c 'rm -f $B/photos/*'"; echo cleared; exit 0; fi
push() { f=$1; [ -f "$f" ] || return 0; n=$(basename "$f" | tr -c 'A-Za-z0-9._\n-' '_')
  case "$n" in *.jpg|*.jpeg|*.png|*.webp|*.gif|*.JPG|*.JPEG|*.PNG) ;; *) echo "skip $f"; return 0;; esac
  adb -s "$S" push "$f" "/data/local/tmp/$n" >/dev/null && adb -s "$S" shell "su -c 'cp /data/local/tmp/$n $B/photos/$n && chmod 644 $B/photos/$n && rm /data/local/tmp/$n'" && echo "pushed $n"; }
for p in "$@"; do if [ -d "$p" ]; then for f in "$p"/*; do push "$f"; done; else push "$p"; fi; done
