#!/usr/bin/env bash
# Neue Version des Pi-Dienstes sicher aufspielen (vom PC aus, Git Bash):
#   scripts/deploy-pi.sh
# 1. Tests – sind sie nicht alle grün, wird nichts aufgespielt.
# 2. Paket schicken (node_modules nur, wenn sich die Abhängigkeiten geändert haben).
# 3. Auf dem Pi: Sicherung, aufspielen, neu starten, prüfen – bei Problemen zurück
#    auf die alte Version (server/monitor/pi-install.sh).
# Ziel: PI=anes@192.168.7.121 (Heimnetz) oder z. B. PI=anes@gympi (Tailscale).
set -euo pipefail
cd "$(dirname "$0")/.."
PI=${PI:-anes@192.168.7.121}
WANT=$(sed -n "s/^export const VERSION = '\(.*\)';/\1/p" server/app.mjs)

echo "▶ Tests …"
if ! npm test --silent >/tmp/gym-deploy-tests.log 2>&1; then
  grep -E "^not ok|✖" /tmp/gym-deploy-tests.log | head -20 || true
  echo "✗ Tests rot – nichts aufgespielt."
  exit 1
fi
echo "  ✓ $(grep -E '^ℹ pass' /tmp/gym-deploy-tests.log | sed 's/ℹ //') Tests grün"

echo "▶ Verbindung zum Pi ($PI) …"
ssh -o ConnectTimeout=8 -o BatchMode=yes "$PI" true \
  || { echo "✗ Pi nicht erreichbar (Heim-WLAN? Tailscale?) – nichts aufgespielt."; exit 1; }

excl=(--exclude=node_modules)
local_lock=$(sha256sum server/package-lock.json | cut -d' ' -f1)
remote_lock=$(ssh "$PI" "sha256sum /opt/gymtracker/package-lock.json 2>/dev/null | cut -d' ' -f1" || true)
if [ "$local_lock" != "$remote_lock" ]; then
  [ -d server/node_modules ] || { echo "✗ Abhängigkeiten geändert, aber server/node_modules fehlt (npm ci in server/)."; exit 1; }
  echo "  Abhängigkeiten geändert – schicke node_modules mit"
  excl=()
fi

echo "▶ Aufspielen von Version $WANT …"
tmp="/tmp/gymdeploy-$$"
tar -czf - -C server "${excl[@]}" . \
  | ssh "$PI" "rm -rf $tmp && mkdir -p $tmp && tar -xzf - -C $tmp && sudo sh $tmp/monitor/pi-install.sh $tmp $WANT; rc=\$?; rm -rf $tmp; exit \$rc"
echo "✓ Fertig."
