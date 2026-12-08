#!/bin/sh
# Netz-Aufpasser (gymnetcheck.timer, alle 2 Minuten, als root):
# Erreicht der Pi seinen Router nicht, wird erst das WLAN neu gestartet, und
# hilft das nicht, der ganze Pi – statt dass jemand den Stecker ziehen muss.
#   3. Fehlversuch (~6 min)  -> NetworkManager neu starten
#   5. Fehlversuch (~10 min) -> nochmal
#   8. Fehlversuch (~16 min) -> Neustart (nur wenn er schon über 1 h läuft,
#      damit ein dauerhaft fehlender Router keine Neustart-Schleife auslöst)
STATE=/run/gymnetcheck.fails
gw=$(ip route show default 2>/dev/null | awk '{print $3; exit}')

if [ -n "$gw" ] && ping -c 2 -W 3 "$gw" >/dev/null 2>&1; then
  [ -f "$STATE" ] && echo "Netz wieder ok (nach $(cat "$STATE") Fehlversuchen)"
  rm -f "$STATE"
  exit 0
fi

n=$(( $(cat "$STATE" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$STATE"
echo "Router ${gw:-?} nicht erreichbar – Fehlversuch $n"
case $n in
  3|5)
    echo "Starte WLAN (NetworkManager) neu"
    systemctl restart NetworkManager
    ;;
esac
if [ "$n" -ge 8 ]; then
  up=$(cut -d. -f1 /proc/uptime)
  if [ "$up" -gt 3600 ]; then
    echo "Netz seit ~16 min weg – starte den Pi neu"
    systemctl reboot
  fi
fi
