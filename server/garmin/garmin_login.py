#!/usr/bin/env python3
"""Einmalige Garmin-Anmeldung auf dem Pi (interaktiv, im Terminal).

Fragt E-Mail, Passwort und ggf. den Bestätigungscode (MFA) ab und speichert
danach NUR die Tokens in GARMIN_TOKENS. Das Passwort wird nirgends gespeichert.

Aufruf auf dem Pi:
  sudo -u gymgarmin /opt/gymgarmin/venv/bin/python /opt/gymgarmin/garmin_login.py
"""

import getpass
import os
import sys

from garminconnect import Garmin, GarminConnectAuthenticationError, GarminConnectTooManyRequestsError

TOKENS = os.environ.get("GARMIN_TOKENS", "/var/lib/gymgarmin/tokens")


def main():
    print("Garmin-Anmeldung für den GymTracker-Pi")
    print("Das Passwort wird nicht gespeichert, nur die Anmelde-Tokens.\n")
    email = input("Garmin-E-Mail: ").strip()
    password = getpass.getpass("Garmin-Passwort (unsichtbar): ")
    if not email or not password:
        print("Abgebrochen.")
        return 1
    os.makedirs(TOKENS, mode=0o700, exist_ok=True)
    try:
        g = Garmin(email=email, password=password,
                   prompt_mfa=lambda: input("Bestätigungscode von Garmin (E-Mail/App): ").strip())
        g.login(TOKENS)
    except GarminConnectAuthenticationError as err:
        print(f"\nAnmeldung fehlgeschlagen: {err}")
        return 2
    except GarminConnectTooManyRequestsError:
        print("\nGarmin bremst gerade (zu viele Anmeldeversuche). Bitte in 30–60 Minuten nochmal.")
        return 3
    finally:
        password = None
    name = getattr(g, "full_name", None) or getattr(g, "display_name", None) or "?"
    print(f"\nAngemeldet als {name}. Tokens gespeichert – du bist fertig.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
