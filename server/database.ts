import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

export function openDatabase(directory: string) {
  mkdirSync(directory, { recursive: true })
  const db = new DatabaseSync(join(directory, 'gatidhara.sqlite'))
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS issues (
      id INTEGER PRIMARY KEY,
      issue_date TEXT UNIQUE NOT NULL,
      published_at TEXT
    );
    CREATE TABLE IF NOT EXISTS pages (
      issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK(position > 0),
      image_url TEXT NOT NULL,
      PRIMARY KEY(issue_id, position)
    );
    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY,
      issue_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('queued', 'processing', 'ready', 'failed')),
      page_count INTEGER NOT NULL DEFAULT 0,
      pages_done INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS revisions_by_date ON revisions(issue_date);
    CREATE TABLE IF NOT EXISTS issue_releases (
      issue_id INTEGER PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
      revision_id TEXT UNIQUE NOT NULL REFERENCES revisions(id)
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      id TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );
  `)
  return db
}
