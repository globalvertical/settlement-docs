// Daily off-process backup for the cloud deployment.
// Creates a consistent SQLite snapshot plus uploaded/template files and packs them as a ZIP.
// Run by Windows Task Scheduler as SYSTEM; uses a temp directory that is removed afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, '..', '..');
const dataDir = path.join(root, 'data');
const backupRoot = path.join(dataDir, 'backups', 'cloud');
const srcDb = path.join(dataDir, 'settlement.sqlite');
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const tmpDir = path.join(backupRoot, `.tmp-${stamp}`);
const zipPath = path.join(backupRoot, `cloud-backup-${stamp}.zip`);
const keep = 14;

fs.mkdirSync(backupRoot, { recursive: true });
fs.rmSync(tmpDir, { recursive: true, force: true });
fs.mkdirSync(tmpDir, { recursive: true });

try {
  // Consistent database snapshot even while the Express process is serving writes.
  const db = new DatabaseSync(srcDb);
  const snapDb = path.join(tmpDir, 'settlement.sqlite');
  db.exec(`VACUUM INTO '${snapDb.replace(/'/g, "''")}'`);
  db.close();

  for (const name of ['uploads', 'templates', 'source-samples']) {
    const from = path.join(dataDir, name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(tmpDir, name), { recursive: true });
  }
  const meta = {
    created_at: new Date().toISOString(),
    source: 'https://settlement-cloud.taile5b846.ts.net/',
    host: process.env.COMPUTERNAME || '',
    contents: ['settlement.sqlite (VACUUM INTO snapshot)', 'data/uploads', 'data/templates', 'data/source-samples'],
    note: 'Secrets (.env) are intentionally not included in this archive.',
  };
  fs.writeFileSync(path.join(tmpDir, 'backup-meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  fs.rmSync(zipPath, { force: true });
  const tar = spawnSync('C:\\Windows\\System32\\tar.exe', ['-a', '-c', '-f', zipPath, '-C', tmpDir, '.'], {
    encoding: 'utf8',
  });
  if (tar.status !== 0) {
    throw new Error(`tar.exe failed (${tar.status}): ${(tar.stderr || tar.stdout || '').slice(0, 500)}`);
  }

  const zips = fs.readdirSync(backupRoot)
    .filter((name) => /^cloud-backup-.*\.zip$/.test(name))
    .map((name) => path.join(backupRoot, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const stale of zips.slice(keep)) fs.rmSync(stale, { force: true });

  console.log(JSON.stringify({
    ok: true,
    file: zipPath,
    bytes: fs.statSync(zipPath).size,
    kept: Math.min(zips.length, keep),
    stamp,
  }));
} catch (e) {
  console.error('backup failed:', e && e.stack || e);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
