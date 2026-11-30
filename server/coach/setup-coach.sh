#!/bin/bash
# Einmalige Einrichtung des KI-Coachs auf dem Pi (interaktiv, mit sudo ausführen).
# Fragt Claude-API-Schlüssel und Telegram-Bot-Token verdeckt ab, findet die
# Chat-ID selbst und schreibt alles nach /etc/gymtracker/coach.env (nur root).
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

read -r -s -p "Telegram-Bot-Token (von @BotFather, Form 123456:ABC...): " TELEGRAM_BOT_TOKEN; echo
if ! [[ "$TELEGRAM_BOT_TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]]; then echo "Das sieht nicht wie ein Bot-Token aus."; exit 1; fi

echo
echo "Öffne jetzt Telegram, such deinen neuen Bot und schick ihm /start."
read -r -p "Wenn erledigt, Enter drücken … " _

# Chat-ID aus der letzten Nachricht an den Bot holen (Token über die Umgebung, nicht in der Prozessliste)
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
NAME=${CHAT#*$'\t'}
read -r -p "Gefunden: Chat von „${NAME}“. Ist das dein Konto? [j/n] " OK
[ "$OK" = "j" ] || { echo "Abgebrochen."; exit 1; }

umask 077
cat > "$ENV_FILE" <<EOF
ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY
TELEGRAM_BOT_TOKEN=$TELEGRAM_BOT_TOKEN
TELEGRAM_CHAT_ID=$TELEGRAM_CHAT_ID
EOF
chmod 600 "$ENV_FILE"; chown root:root "$ENV_FILE"

TELEGRAM_BOT_TOKEN="$TELEGRAM_BOT_TOKEN" TELEGRAM_CHAT_ID="$TELEGRAM_CHAT_ID" python3 - <<'PY'
import json, os, urllib.request
tok, chat = os.environ["TELEGRAM_BOT_TOKEN"], os.environ["TELEGRAM_CHAT_ID"]
body = json.dumps({"chat_id": chat, "text": "✅ GymTracker-Coach ist verbunden. Ab jetzt kommt hier jeden Abend dein Bericht."}).encode()
req = urllib.request.Request(f"https://api.telegram.org/bot{tok}/sendMessage", data=body, headers={"Content-Type": "application/json"})
urllib.request.urlopen(req, timeout=20).read()
PY

systemctl restart gymtracker
systemctl enable --now gymcoach.timer >/dev/null 2>&1
sleep 1
echo
echo "Fertig. In Telegram sollte jetzt eine Testnachricht stehen."
echo "Der Abendbericht kommt täglich um 21:45 (Nachzügler 23:30)."
journalctl -u gymtracker -n 1 --no-pager -o cat
