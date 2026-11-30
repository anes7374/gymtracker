#!/bin/bash
# Einmalige Einrichtung des KI-Coachs auf dem Pi (interaktiv, mit sudo ausführen).
# Fragt den Claude-API-Schlüssel verdeckt ab (Telegram optional) und schreibt
# alles nach /etc/gymtracker/coach.env (nur root lesbar).
#
#   sudo bash /opt/gymtracker/coach/setup-coach.sh
set -euo pipefail

ENV_FILE=/etc/gymtracker/coach.env
if [ "$(id -u)" -ne 0 ]; then echo "Bitte mit sudo ausführen."; exit 1; fi

echo "KI-Coach einrichten"
echo "Die Eingaben sind unsichtbar und werden nur auf diesem Pi gespeichert."
echo

read -r -s -p "Claude-API-Schlüssel (beginnt mit sk-ant-): " ANTHROPIC_API_KEY; echo
case "$ANTHROPIC_API_KEY" in sk-ant-*) ;; *) echo "Das sieht nicht wie ein Claude-API-Schlüssel aus."; exit 1;; esac

TELEGRAM_BOT_TOKEN=""
TELEGRAM_CHAT_ID=""
read -r -p "Zusätzlich Telegram verwenden? [j/N] " USE_TG
if [ "${USE_TG:-n}" = "j" ]; then
  read -r -s -p "Telegram-Bot-Token (von @BotFather, Form 123456:ABC...): " TELEGRAM_BOT_TOKEN; echo
  if ! [[ "$TELEGRAM_BOT_TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]]; then echo "Das sieht nicht wie ein Bot-Token aus."; exit 1; fi
  echo "Öffne Telegram, such deinen Bot und schick ihm /start."
  read -r -p "Wenn erledigt, Enter drücken … " _
  # Chat-ID aus der letzten Nachricht an den Bot (Token über die Umgebung, nicht in der Prozessliste)
  CHAT=$(TELEGRAM_BOT_TOKEN="$TELEGRAM_BOT_TOKEN" python3 - <<'PY'
import json, os, urllib.request
tok = os.environ["TELEGRAM_BOT_TOKEN"]
with urllib.request.urlopen(f"https://api.telegram.org/bot{tok}/getUpdates", timeout=20) as r:
    data = json.load(r)
chats = [u["message"]["chat"] for u in data.get("result", []) if "message" in u and u["message"]["chat"].get("type") == "private"]
if chats:
    c = chats[-1]
    print(f'{c["id"]}\t{c.get("first_name", "")}')
PY
)
  if [ -z "$CHAT" ]; then echo "Keine Nachricht gefunden. Schick dem Bot /start und starte das Skript neu."; exit 1; fi
  TELEGRAM_CHAT_ID=${CHAT%%$'\t'*}
  read -r -p "Gefunden: Chat von „${CHAT#*$'\t'}“. Ist das dein Konto? [j/n] " OK
  [ "$OK" = "j" ] || { echo "Abgebrochen."; exit 1; }
fi

umask 077
{
  echo "ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY"
  if [ -n "$TELEGRAM_BOT_TOKEN" ]; then
    echo "TELEGRAM_BOT_TOKEN=$TELEGRAM_BOT_TOKEN"
    echo "TELEGRAM_CHAT_ID=$TELEGRAM_CHAT_ID"
  fi
} > "$ENV_FILE"
chmod 600 "$ENV_FILE"; chown root:root "$ENV_FILE"

systemctl restart gymtracker
systemctl enable --now gymcoach.timer >/dev/null 2>&1
sleep 1.5

# Test: Mitteilung an alle Geräte, bei denen Benachrichtigungen an sind
. /etc/gymtracker/env
RES=$(curl -s -X POST -H "Authorization: Bearer $GYM_TOKEN" http://127.0.0.1:8787/push/test || true)
echo
journalctl -u gymtracker -n 1 --no-pager -o cat
case "$RES" in
  *'"delivered":0'*|'') echo "Noch kein Gerät für Benachrichtigungen angemeldet – in der App unter Mehr → Raspberry Pi → Benachrichtigungen einschalten.";;
  *) echo "Test-Mitteilung geschickt – sie sollte gleich auf dem iPhone erscheinen.";;
esac
echo "Fertig. Der Abendbericht kommt täglich um 22:30 (Nachzügler 23:30)."
