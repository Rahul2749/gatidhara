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
    CREATE TABLE IF NOT EXISTS daily_news (
      url TEXT PRIMARY KEY,
      day TEXT NOT NULL,
      headline TEXT NOT NULL CHECK(json_valid(headline))
    );
    CREATE INDEX IF NOT EXISTS daily_news_by_day ON daily_news(day);
    CREATE TABLE IF NOT EXISTS daily_reports (
      url TEXT PRIMARY KEY REFERENCES daily_news(url) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK(status IN ('writing','retry','skipped','published')),
      attempts INTEGER NOT NULL DEFAULT 1,
      attempted_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS article_images (
      id TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS articles (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      draft TEXT NOT NULL CHECK(json_valid(draft)),
      live TEXT CHECK(json_valid(live)),
      version INTEGER NOT NULL DEFAULT 1,
      category TEXT GENERATED ALWAYS AS (json_extract(live, '$.category')),
      publication TEXT GENERATED ALWAYS AS (json_extract(live, '$.publishedAt')),
      image TEXT GENERATED ALWAYS AS (json_extract(live, '$.image')),
      edition TEXT GENERATED ALWAYS AS (json_extract(live, '$.issue')),
      page INTEGER GENERATED ALWAYS AS (json_extract(live, '$.page'))
    );
    CREATE INDEX IF NOT EXISTS articles_by_time ON articles(publication DESC);
    CREATE INDEX IF NOT EXISTS articles_by_category ON articles(category, publication DESC);
    CREATE INDEX IF NOT EXISTS articles_by_page ON articles(edition, page);
    CREATE INDEX IF NOT EXISTS articles_by_image ON articles(image);
    CREATE UNIQUE INDEX IF NOT EXISTS articles_by_daily_story ON articles(json_extract(live, '$.dailyUrl'))
      WHERE json_extract(live, '$.dailyUrl') IS NOT NULL;
  `)
  return db
}
