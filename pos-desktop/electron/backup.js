/**
 * Backups. A backup is one .absbackup file (a copy of the database, pictures included):
 * - automatic: when the app closes, after Print end of day, and once a day; the newest 30 are kept
 *   in the app's own folder;
 * - "Back up to flash drive": saved wherever the owner picks;
 * - restore: replaces this computer's records with a backup's, then restarts the app.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { isAbsPosDatabase } = require('./db');

const EXTENSION = '.absbackup';
const KEEP = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const stamp = (date = new Date()) => {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}-${pad(date.getMinutes())}`;
};

/** Writes a complete, standalone copy of the database to `file`. */
function backupTo(db, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.part`;
  fs.rmSync(temp, { force: true });
  db.prepare('VACUUM INTO ?').run(temp);
  // Turn the copy into a plain single file (no -wal / -shm companions) before it gets its real name.
  const copy = new DatabaseSync(temp);
  copy.exec('PRAGMA journal_mode = DELETE');
  copy.close();
  fs.renameSync(temp, file);
  return file;
}

function listBackups(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith(EXTENSION))
    .map((name) => {
      const file = path.join(dir, name);
      const stat = fs.statSync(file);
      return { name, file, size: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

/** Saves an automatic backup and keeps only the newest ones. */
function autoBackup(db, dir, reason = 'auto') {
  const file = path.join(dir, `ABS POS ${stamp()} ${reason}${EXTENSION}`);
  backupTo(db, file);
  for (const old of listBackups(dir).slice(KEEP)) fs.rmSync(old.file, { force: true });
  return file;
}

/** Once a day: whether the newest automatic backup is older than a day. */
function needsDailyBackup(dir, now = Date.now()) {
  const newest = listBackups(dir)[0];
  return !newest || now - new Date(newest.modifiedAt).getTime() > DAY_MS;
}

function defaultFileName() {
  return `ABS POS backup ${stamp()}${EXTENSION}`;
}

/** Checks a file before restoring it. */
function checkBackupFile(file) {
  const result = isAbsPosDatabase(file);
  if (!result.ok) throw new Error('That file is not an ABS POS backup.');
  if (result.newer) throw new Error('That backup was made by a newer ABS POS. Install the latest version first.');
  return result;
}

/**
 * Puts the backup in place of the database file. The database must be closed first.
 * The current records are saved to the backups folder before they are replaced.
 */
function restoreFrom(source, { dbFile, backupsDir }) {
  checkBackupFile(source);
  if (fs.existsSync(dbFile)) {
    fs.mkdirSync(backupsDir, { recursive: true });
    const before = new DatabaseSync(dbFile);
    try {
      backupTo(before, path.join(backupsDir, `ABS POS ${stamp()} before-restore${EXTENSION}`));
    } finally {
      before.close();
    }
  }
  for (const suffix of ['-wal', '-shm']) fs.rmSync(`${dbFile}${suffix}`, { force: true });
  fs.copyFileSync(source, dbFile);
}

module.exports = { EXTENSION, backupTo, autoBackup, listBackups, needsDailyBackup, defaultFileName, checkBackupFile, restoreFrom };
