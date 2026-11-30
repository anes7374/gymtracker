// Startpunkt auf dem Pi (systemd). Einstellungen über Umgebungsvariablen:
//   GYM_TOKEN            geheimer Schlüssel (Pflicht)
//   GYM_DATA_DIR         Datenordner (Standard: $STATE_DIRECTORY oder ./data)
//   GYM_PORT             Port (Standard 8787, nur lokal – Tailscale leitet weiter)
//   GYM_ALLOWED_ORIGINS  erlaubte App-Adressen, durch Komma getrennt
// Coach (optional, aus /etc/gymtracker/coach.env):
//   ANTHROPIC_API_KEY    Claude-API-Schlüssel
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID   Antwort per Telegram
//   COACH_MODEL, COACH_EFFORT              optional (Standard: claude-opus-5-5, medium)
//   Prompt: systemd-Credential „coach-prompt“ (Datei /etc/gymtracker/coach-prompt.txt)
//           oder COACH_PROMPT_FILE

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp, VERSION } from './app.mjs';

async function loadPrompt() {
  const file = process.env.COACH_PROMPT_FILE
    || (process.env.CREDENTIALS_DIRECTORY ? join(process.env.CREDENTIALS_DIRECTORY, 'coach-prompt') : null);
  if (!file) return null;
  try { return (await readFile(file, 'utf8')).trim() || null; } catch { return null; }
}

const system = await loadPrompt();
let client = null;
const coach = process.env.ANTHROPIC_API_KEY && system ? {
  system,
  model: process.env.COACH_MODEL || undefined,
  effort: process.env.COACH_EFFORT || undefined,
  telegram: { token: process.env.TELEGRAM_BOT_TOKEN, chatId: process.env.TELEGRAM_CHAT_ID },
  // SDK erst laden, wenn der Coach wirklich gefragt wird
  getClient: async () => {
    if (!client) {
      const { default: Anthropic } = await import('@anthropic-ai/sdk');
      client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    }
    return client;
  },
} : null;

const { server } = await createApp({
  dataDir: process.env.GYM_DATA_DIR || process.env.STATE_DIRECTORY || './data',
  token: process.env.GYM_TOKEN,
  allowedOrigins: (process.env.GYM_ALLOWED_ORIGINS || 'https://anes7374.github.io').split(',').map((s) => s.trim()).filter(Boolean),
  coach,
});
const port = Number(process.env.GYM_PORT) || 8787;
server.listen(port, '127.0.0.1', () => console.log(`GymTracker-Dienst ${VERSION} auf 127.0.0.1:${port} · Coach ${coach ? 'bereit' : 'nicht eingerichtet'}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
