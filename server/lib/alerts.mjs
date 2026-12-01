// Überwachung: Wann soll der Pi selbst eine Warnung per Push schicken, und
// was meldet die öffentliche Seite /health (für den Wächter auf GitHub)?
// Alles reine Funktionen – der Zustand liegt in alerts.json.

const HOUR = 3600_000;

/** Garmin darf so lange still sein (nachts holt der Timer nicht: 23:20 → 06:20). */
export const GARMIN_MAX_AGE = 8 * HOUR;
/** Der Coach-Timer läuft jeden Abend – länger ohne Lauf heißt: Timer kaputt. */
export const COACH_MAX_AGE = 26 * HOUR;
/** Kurze Netz- oder Garmin-Störungen nicht melden, erst wenn sie so lange dauern. */
export const GARMIN_GRACE = 3 * HOUR;
/** Dauert eine Störung an: höchstens so oft erinnern. */
export const REMIND_EVERY = 24 * HOUR;

const GARMIN_TEXT = {
  auth: 'Garmin-Anmeldung abgelaufen – auf dem Pi muss garmin_login.py einmal neu laufen.',
  rate: 'Garmin bremst gerade die Abfragen (zu viele Anfragen).',
  network: 'Der Pi erreicht Garmin nicht (Netzwerk).',
  error: 'Beim Abholen der Garmin-Daten gibt es einen Fehler.',
};

/**
 * Nach jeder Meldung des Garmin-Abholskripts: Warnung fällig?
 * prev: bisheriger Zustand { failSince, notifiedAt, kind } oder null
 * Rückgabe: { state, alert: { title, body } | null }
 */
export function garminAlert(prev, status, now) {
  const p = prev || {};
  if (!status) return { state: p, alert: null };
  if (status.ok) {
    const alert = p.notifiedAt != null ? { title: '✅ Garmin läuft wieder', body: 'Die Garmin-Daten kommen wieder an.' } : null;
    return { state: {}, alert };
  }
  const kind = GARMIN_TEXT[status.kind] ? status.kind : 'error';
  const failSince = p.failSince ?? now;
  // Anmeldung abgelaufen geht nicht von selbst weg -> sofort; Rest erst nach der Schonfrist
  const due = kind === 'auth' || now - failSince >= GARMIN_GRACE;
  const remind = p.notifiedAt == null || now - p.notifiedAt >= REMIND_EVERY;
  const state = { failSince, kind, notifiedAt: p.notifiedAt ?? null };
  if (!due || !remind) return { state, alert: null };
  const since = now - failSince >= HOUR ? ` (seit ${Math.round((now - failSince) / HOUR)} h)` : '';
  return {
    state: { ...state, notifiedAt: now },
    alert: { title: '⚠️ Garmin-Daten kommen nicht an', body: GARMIN_TEXT[kind] + since },
  };
}

/**
 * Meldungen von systemd (OnFailure) – nur bekannte Dienste. Garmin meldet seine
 * Probleme selbst (garminAlert), bleibt es ganz still, merkt es der Wächter.
 */
export const UNIT_TEXT = {
  'gymcoach.service': 'Der Abendbericht vom Coach konnte nicht angefordert werden.',
};

/**
 * Warnung für einen fehlgeschlagenen Dienst? Höchstens alle 6 h pro Dienst.
 * Rückgabe: { state, alert } (state = Zeitpunkte der letzten Warnung je Dienst)
 */
export function unitAlert(prev, unit, now) {
  const p = prev || {};
  if (!UNIT_TEXT[unit]) return { state: p, alert: null, unknown: true };
  if (p[unit] != null && now - p[unit] < 6 * HOUR) return { state: p, alert: null };
  return { state: { ...p, [unit]: now }, alert: { title: '⚠️ Pi: Dienst fehlgeschlagen', body: UNIT_TEXT[unit] } };
}

/**
 * Für die öffentliche Seite /health: nur ok/nicht ok und Alter – keine Daten.
 * garminStatus: Meldung des Abholskripts · coachAuto: letzter Timer-Lauf { at, result }
 */
export function healthChecks({ garminStatus, coachReady, coachAuto, now }) {
  const ageMin = (at) => (at ? Math.round((now - at) / 60000) : null);
  const garmin = {
    ok: !!(garminStatus?.ok && now - garminStatus.at < GARMIN_MAX_AGE),
    ageMin: ageMin(garminStatus?.at),
    ...(garminStatus && !garminStatus.ok ? { problem: GARMIN_TEXT[garminStatus.kind] ? garminStatus.kind : 'error' } : {}),
  };
  // Noch nie gelaufen (gerade frisch aufgespielt) zählt als ok – sonst Fehlalarm
  const coach = !coachReady
    ? { ok: true, configured: false }
    : {
      ok: !coachAuto || (coachAuto.result !== 'error' && now - coachAuto.at < COACH_MAX_AGE),
      ageMin: ageMin(coachAuto?.at),
      ...(coachAuto?.result === 'error' ? { problem: 'error' } : {}),
    };
  return { ok: garmin.ok && coach.ok, checks: { garmin, coach } };
}
