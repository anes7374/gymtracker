// Startpunkt auf dem Pi (systemd). Einstellungen über Umgebungsvariablen:
//   GYM_TOKEN            geheimer Schlüssel (Pflicht)
//   GYM_DATA_DIR         Datenordner (Standard: $STATE_DIRECTORY oder ./data)
//   GYM_PORT             Port (Standard 8787, nur lokal – Tailscale leitet weiter)
//   GYM_ALLOWED_ORIGINS  erlaubte App-Adressen, durch Komma getrennt

import { createApp, VERSION } from './app.mjs';

const { server } = await createApp({
  dataDir: process.env.GYM_DATA_DIR || process.env.STATE_DIRECTORY || './data',
  token: process.env.GYM_TOKEN,
  allowedOrigins: (process.env.GYM_ALLOWED_ORIGINS || 'https://anes7374.github.io').split(',').map((s) => s.trim()).filter(Boolean),
});
const port = Number(process.env.GYM_PORT) || 8787;
server.listen(port, '127.0.0.1', () => console.log(`GymTracker-Dienst ${VERSION} auf 127.0.0.1:${port}`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
