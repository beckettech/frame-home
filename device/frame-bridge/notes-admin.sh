#!/bin/sh
# HOST side (you run it, over adb). Manage the LAN love-notes feature. Nothing here touches the firewall.
#   ./notes-admin.sh <adb-serial> pin       prompt for a PIN locally (hidden) and store it on the frame (chmod 600). Enables the :8766 listener at next start.
#   ./notes-admin.sh <adb-serial> clear     delete all notes
#   ./notes-admin.sh <adb-serial> disable   remove the PIN (notes refuse) -- also stops the listener at next start
set -e; S=${1:?adb serial}; A=${2:?pin|clear|disable}; B=/data/local/frame-bridge
case "$A" in
  pin) printf 'New PIN (4-12 digits, will not echo): '; stty -echo; read -r P; stty echo; echo
       case "$P" in ''|*[!0-9]*) echo "digits only"; exit 1;; esac; [ ${#P} -ge 4 ] && [ ${#P} -le 12 ] || { echo "4-12 digits"; exit 1; }
       printf 'PIN=%s\n' "$P" | adb -s "$S" shell "su -c 'cat > $B/notes.conf && chmod 600 $B/notes.conf'"; echo "PIN stored on the frame. Restart the bridge (start.sh) to open the listener.";;
  clear) adb -s "$S" shell "su -c 'rm -f $B/notes.jsonl $B/data/notes.json'"; echo cleared;;
  disable) adb -s "$S" shell "su -c 'rm -f $B/notes.conf; pkill -f \"httpd -p 0.0.0.0:8766\"'"; echo disabled;;
  *) echo "pin|clear|disable"; exit 1;;
esac
