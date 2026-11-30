// Einfacher Datei-Speicher: JSON-Dateien im Datenordner, sicher geschrieben
// (erst Temp-Datei, dann umbenennen – ein Stromausfall hinterlässt nie eine
// halbe Datei). Backups werden rotiert.

import { readFile, writeFile, rename, mkdir, readdir, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';

export function createStore(dir, { keepBackups = 30 } = {}) {
  const file = (name) => join(dir, name);
  const backupDir = join(dir, 'backups');

  async function readJSON(name, fallback) {
    try {
      return JSON.parse(await readFile(file(name), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  }

  async function writeAtomic(path, text) {
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, text, { mode: 0o600 });
    await rename(tmp, path);
  }

  return {
    async init() {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await mkdir(backupDir, { recursive: true, mode: 0o700 });
    },
    readJSON,
    writeJSON: (name, value) => writeAtomic(file(name), JSON.stringify(value)),

    /** Backup der App speichern (Text, schon geprüft). Behält die neuesten `keepBackups`. */
    async saveBackup(text, now = Date.now()) {
      const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
      const name = `backup-${stamp}.json`;
      await writeAtomic(join(backupDir, name), text);
      const all = (await readdir(backupDir)).filter((f) => /^backup-.*\.json$/.test(f)).sort();
      for (const old of all.slice(0, Math.max(0, all.length - keepBackups))) await unlink(join(backupDir, old)).catch(() => {});
      return name;
    },

    /** Neuestes Backup: { name, text, size } oder null. */
    async latestBackup() {
      const all = (await readdir(backupDir).catch(() => [])).filter((f) => /^backup-.*\.json$/.test(f)).sort();
      if (!all.length) return null;
      const name = all[all.length - 1];
      const path = join(backupDir, name);
      return { name, text: await readFile(path, 'utf8'), size: (await stat(path)).size };
    },

    async listBackups() {
      const all = (await readdir(backupDir).catch(() => [])).filter((f) => /^backup-.*\.json$/.test(f)).sort();
      return Promise.all(all.map(async (name) => ({ name, size: (await stat(join(backupDir, name))).size })));
    },
  };
}
