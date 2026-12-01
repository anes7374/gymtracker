#!/bin/sh
# Von gymalert@.service aufgerufen, wenn ein Dienst fehlschlägt (OnFailure=).
# $1 = Name des Dienstes, z. B. gymcoach.service (oder ohne .service). Der Pi schickt dann einen Push.
unit="${1%.service}.service"
exec curl -fsS --max-time 30 -X POST \
  -H "Authorization: Bearer $GYM_TOKEN" -H "Content-Type: application/json" \
  --data "{\"unit\":\"$unit\"}" \
  -o /dev/null -w "Warnung $unit: HTTP %{http_code}\n" \
  http://127.0.0.1:8787/alert
