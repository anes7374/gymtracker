#!/bin/sh
# Vom Timer aufgerufen (gymcoach.service): Abendbericht beim lokalen Dienst anfordern.
# Eigene Datei, weil systemd Anführungszeichen in ExecStart anders auslegt als die Shell.
exec curl -fsS --max-time 300 -X POST \
  -H "Authorization: Bearer $GYM_TOKEN" -H "Content-Type: application/json" \
  --data '{"auto":true}' \
  -o /dev/null -w "Coach: HTTP %{http_code}\n" \
  http://127.0.0.1:8787/coach/run
