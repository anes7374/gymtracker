#!/usr/bin/env python3
"""Garmin-Tageswerte abholen und an den GymTracker-Dienst auf dem Pi geben.

Läuft per systemd-Timer als Benutzer „gymgarmin“. Meldet sich mit den
gespeicherten Tokens an (die einmalige Anmeldung macht garmin_login.py),
holt die letzten Tage und schickt einen schlanken Ausschnitt an
POST /garmin. Die eigentliche Umwandlung macht der Node-Dienst
(server/lib/garmin.mjs, mit Tests).

Umgebung: GYM_TOKEN (Pflicht), GYM_API (Standard http://127.0.0.1:8787),
GARMIN_TOKENS (Standard /var/lib/gymgarmin/tokens), GARMIN_DAYS (Standard 3).
"""

import datetime
import json
import os
import sys
import urllib.request

from garminconnect import (
    Garmin,
    GarminConnectAuthenticationError,
    GarminConnectConnectionError,
    GarminConnectTooManyRequestsError,
)

TOKENS = os.environ.get("GARMIN_TOKENS", "/var/lib/gymgarmin/tokens")
API = os.environ.get("GYM_API", "http://127.0.0.1:8787").rstrip("/")
DAYS = max(1, min(14, int(os.environ.get("GARMIN_DAYS", "3"))))

STATS_KEYS = (
    "totalSteps", "dailyStepGoal", "activeKilocalories", "restingHeartRate",
    "moderateIntensityMinutes", "vigorousIntensityMinutes", "averageStressLevel",
    "bodyBatteryHighestValue", "bodyBatteryLowestValue", "bodyBatteryAtWakeTime",
)
SLEEP_KEYS = (
    "sleepTimeSeconds", "deepSleepSeconds", "lightSleepSeconds", "remSleepSeconds",
    "awakeSleepSeconds", "sleepStartTimestampLocal", "sleepEndTimestampLocal",
    "avgSleepHRV", "averageRespirationValue", "sleepScores",
    "napTimeSeconds", "dailyNapDTOS",
)
HRV_KEYS = ("lastNightAvg", "weeklyAvg", "status")


def pick(obj, keys):
    if not isinstance(obj, dict):
        return None
    out = {k: obj[k] for k in keys if obj.get(k) is not None}
    return out or None


def post(payload):
    token = os.environ["GYM_TOKEN"]
    req = urllib.request.Request(
        API + "/garmin",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as res:
        return json.loads(res.read().decode("utf-8"))


def report_error(kind, message):
    try:
        post({"days": [], "status": {"kind": kind, "message": message}})
    except Exception as err:  # Dienst aus? Dann steht es wenigstens im Journal.
        print(f"Status konnte nicht gemeldet werden: {err}", file=sys.stderr)
    print(f"{kind}: {message}", file=sys.stderr)


def safe(fn, *args):
    """Einzelne Abfrage: fehlende Daten sind normal (z. B. Uhr nachts nicht getragen)."""
    try:
        return fn(*args)
    except (GarminConnectAuthenticationError, GarminConnectTooManyRequestsError):
        raise
    except Exception as err:
        print(f"{fn.__name__}{args}: {err}", file=sys.stderr)
        return None


def main():
    if not os.path.isdir(TOKENS) and not os.path.isfile(TOKENS):
        report_error("auth", "Garmin noch nicht angemeldet – garmin_login.py auf dem Pi ausführen")
        return 2
    try:
        g = Garmin()
        g.login(TOKENS)
        today = datetime.date.today()
        days = []
        for i in range(DAYS):
            d = (today - datetime.timedelta(days=i)).isoformat()
            stats = safe(g.get_stats, d)
            sleep = safe(g.get_sleep_data, d)
            hrv = safe(g.get_hrv_data, d)
            days.append({
                "date": d,
                "stats": pick(stats, STATS_KEYS),
                "sleep": pick((sleep or {}).get("dailySleepDTO"), SLEEP_KEYS),
                "hrv": pick((hrv or {}).get("hrvSummary"), HRV_KEYS),
            })
    except GarminConnectAuthenticationError:
        report_error("auth", "Garmin-Anmeldung abgelaufen – bitte garmin_login.py auf dem Pi neu ausführen")
        return 2
    except GarminConnectTooManyRequestsError:
        report_error("rate", "Garmin bremst gerade (zu viele Anfragen) – nächster Versuch später")
        return 0
    except GarminConnectConnectionError as err:
        report_error("network", f"Garmin nicht erreichbar: {str(err)[:120]}")
        return 0
    except Exception as err:
        report_error("error", f"Unerwarteter Fehler: {type(err).__name__}: {str(err)[:120]}")
        return 1

    result = post({"days": days, "status": {"kind": "ok"}})
    print(f"Garmin: {result.get('received')} Tage, neu {result.get('added')}, geändert {result.get('changed')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
