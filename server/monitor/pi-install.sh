#!/bin/sh
# Läuft auf dem Pi (als root), aufgerufen von scripts/deploy-pi.sh.
# Spielt die neue Version auf, prüft sie und setzt bei Problemen alles zurück.
#   $1 = Ordner mit dem neuen server/-Inhalt   $2 = erwartete Version (z. B. 1.7.0)
set -eu
SRC=$1
WANT=$2
APP=/opt/gymtracker
PREV=/opt/gymtracker.prev
UNITS=/etc/systemd/system
PORT=8787

say() { echo "  $*"; }

# --- 1. Sicherung der laufenden Version (Programm, Dienste, Garmin-Skripte)
rm -rf "$PREV"
cp -a "$APP" "$PREV"
mkdir -p "$PREV/.units" "$PREV/.garmin"
cp -a "$UNITS"/gym* "$PREV/.units/"
cp -a /opt/gymgarmin/*.py "$PREV/.garmin/"

rollback() {
  echo "  ✗ $1 – setze auf die alte Version zurück"
  rm -rf "$APP"
  cp -a "$PREV" "$APP"
  rm -rf "$APP/.units" "$APP/.garmin"
  rm -f "$UNITS"/gym*
  cp -a "$PREV/.units/"* "$UNITS/"
  cp -a "$PREV/.garmin/"*.py /opt/gymgarmin/
  systemctl daemon-reload
  systemctl restart gymtracker
  sleep 3
  if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/health" >/dev/null; then
    echo "  ↩ Alte Version läuft wieder."
  else
    echo "  ⚠️ Auch die alte Version antwortet nicht – bitte Claude Bescheid geben."
  fi
  exit 1
}

# --- 2. Programm kopieren (node_modules nur, wenn mitgeschickt)
tar -C "$SRC" --exclude=node_modules -cf - . | tar -C "$APP" -xf - --no-same-owner
if [ -d "$SRC/node_modules" ]; then
  rm -rf "$APP/node_modules"
  cp -a "$SRC/node_modules" "$APP/"
  say "Abhängigkeiten erneuert"
fi
chown -R root:root "$APP"
chmod -R a+rX "$APP"

# --- 3. Dienste und Garmin-Skripte, nur was sich geändert hat
changed=""
for f in "$SRC"/coach/*.service "$SRC"/coach/*.timer "$SRC"/garmin/*.service "$SRC"/garmin/*.timer "$SRC"/garmin/*.path "$SRC"/monitor/*.service "$SRC"/monitor/*.timer; do
  [ -f "$f" ] || continue
  n=$(basename "$f")
  if ! cmp -s "$f" "$UNITS/$n"; then
    install -m 644 -o root -g root "$f" "$UNITS/$n"
    changed="$changed $n"
  fi
done
for f in "$SRC"/garmin/*.py; do
  n=$(basename "$f")
  cmp -s "$f" "/opt/gymgarmin/$n" || { install -m 644 -o root -g root "$f" "/opt/gymgarmin/$n"; changed="$changed $n"; }
done
# Systemeinstellungen (Protokoll, WLAN-Stromsparen)
put_conf() {
  mkdir -p "$(dirname "$2")"
  cmp -s "$1" "$2" || { install -m 644 -o root -g root "$1" "$2"; changed="$changed $(basename "$2")"; }
}
put_conf "$SRC/monitor/journald-gympi.conf" /etc/systemd/journald.conf.d/90-gympi.conf
put_conf "$SRC/monitor/nm-wifi-powersave.conf" /etc/NetworkManager/conf.d/gympi-wifi-powersave.conf
if [ -n "$changed" ]; then
  systemctl daemon-reload
  say "Aktualisiert:$changed"
fi
case "$changed" in *90-gympi.conf*) mkdir -p /var/log/journal; systemctl restart systemd-journald ;; esac
# WLAN-Einstellung wirkt erst nach Neuverbindung – nicht hier (würde SSH kappen), sondern beim nächsten Neustart
for t in "$SRC"/monitor/*.timer; do [ -f "$t" ] && systemctl enable --now "$(basename "$t")" >/dev/null 2>&1; done
systemd-analyze verify "$UNITS"/gym*.service "$UNITS"/gym*.timer "$UNITS"/gym*.path >/dev/null 2>&1 \
  || rollback "systemd meldet Fehler in den Dienst-Dateien"

# --- 4. Neu starten und prüfen
systemctl restart gymtracker
ok=""
for i in $(seq 1 20); do
  sleep 1
  if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/health" 2>/dev/null | grep -q "\"version\":\"$WANT\""; then ok=1; break; fi
done
[ -n "$ok" ] || rollback "Dienst startet nicht oder meldet die falsche Version"

TOKEN=$(sed -n 's/^GYM_TOKEN=//p' /etc/gymtracker/env)
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$PORT/status")
[ "$code" = "200" ] || rollback "/status antwortet mit $code"
code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 -X POST -H "Authorization: Bearer $TOKEN" -d '{"minAge":86400000}' "http://127.0.0.1:$PORT/garmin/refresh")
[ "$code" = "200" ] || rollback "/garmin/refresh antwortet mit $code"
for u in gymcoach.timer gymgarmin.timer gymgarmin-refresh.path gymnetcheck.timer; do
  systemctl is-active --quiet "$u" || rollback "$u läuft nicht"
done

say "✓ Version $WANT läuft, alle Prüfungen grün"
curl -s "http://127.0.0.1:$PORT/health"; echo
