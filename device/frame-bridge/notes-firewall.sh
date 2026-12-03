#!/system/bin/sh
# DOCUMENTED DEVICE SCRIPT -- NOT APPLIED by install.sh, start.sh or anything else. You run it on purpose, as root, over adb:
#   adb shell su -c 'LAN=192.168.0.0/24 sh /data/local/frame-bridge/notes-firewall.sh apply'
#   ... status | remove
# Goal: while the love-notes listener (TCP 8766) is open, accept inbound LAN traffic ONLY to that port.
# Everything else new from the network is dropped. Loopback (the dashboard talking to 127.0.0.1:8765) and replies to the frame's own
# outbound connections are always allowed. Rules live in their own chain (FRAME_IN) and are NOT persistent: a reboot clears them.
# Environment:  LAN=<your subnet CIDR> (required for apply)   NOTES_PORT=8766   ALLOW_ADB=1 also keep TCP 5555 open from LAN (wireless adb)
# Read first: this can cut off wireless adb / other apps that listen on the frame. Try it with USB adb attached; `remove` undoes it.
P=${NOTES_PORT:-8766}; C=FRAME_IN
case "$1" in
  apply)
    [ -n "$LAN" ] || { echo "set LAN=<subnet>, e.g. LAN=192.168.0.0/24"; exit 1; }
    iptables -N $C 2>/dev/null || iptables -F $C
    iptables -A $C -i lo -j ACCEPT
    iptables -A $C -m state --state ESTABLISHED,RELATED -j ACCEPT
    iptables -A $C -p udp --dport 68 -j ACCEPT                       # DHCP replies
    iptables -A $C -p icmp -j ACCEPT
    iptables -A $C -p tcp --dport "$P" -s "$LAN" -j ACCEPT           # the one thing we want: phones on the LAN post notes
    [ -n "$ALLOW_ADB" ] && iptables -A $C -p tcp --dport 5555 -s "$LAN" -j ACCEPT
    iptables -A $C -j DROP
    iptables -C INPUT -j $C 2>/dev/null || iptables -I INPUT 1 -j $C
    echo "applied: only tcp/$P from $LAN accepted inbound";;
  remove) iptables -D INPUT -j $C 2>/dev/null; iptables -F $C 2>/dev/null; iptables -X $C 2>/dev/null; echo removed;;
  status) iptables -L $C -n -v --line-numbers 2>&1; iptables -L INPUT -n --line-numbers | head -n 5;;
  *) echo "usage: LAN=<cidr> $0 apply|remove|status"; exit 1;;
esac
