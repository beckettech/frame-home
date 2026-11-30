#!/system/bin/sh
# Start the bridge (as root). Put this line in your boot hook (e.g. frame-boot-hook.sh) after Wi-Fi/boot.
# Requires busybox with httpd:  adb shell 'busybox --list | grep httpd'   (NOT verified on every frame).
B=/data/local/frame-bridge
chmod 755 $B/*.sh $B/www/cgi-bin/*
chmod 600 $B/calendars.conf 2>/dev/null   # calendar URLs are secrets
pkill -f frame-lux.sh 2>/dev/null
nohup sh $B/frame-lux.sh >/dev/null 2>&1 &
pkill -f ics-refresh.sh 2>/dev/null
nohup sh $B/ics-refresh.sh >/dev/null 2>&1 &   # fetch calendars.conf URLs every 15 min
# loopback only (127.0.0.1): nothing on the LAN can read lux or blank the screen
busybox httpd -p 127.0.0.1:8765 -h $B/www -c $B/httpd.conf
# Love notes (optional): only starts if a PIN was set with notes-admin.sh. LAN listener on :8766 (plain HTTP).
pkill -f "httpd -p 0.0.0.0:8766" 2>/dev/null
mkdir -p $B/data
chmod 755 $B/notes-www/cgi-bin/* 2>/dev/null
if [ -s $B/notes.conf ]; then chmod 600 $B/notes.conf; busybox httpd -p 0.0.0.0:8766 -h $B/notes-www; fi
