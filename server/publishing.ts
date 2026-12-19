import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, open, rm, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Router, type Request, type Response } from 'express'
import { MAX_PDF_BYTES, type Revision } from '../shared/admin.ts'
import { createProcessor, pageKey } from './processing.ts'
import type { Storage } from './storage.ts'

const mediaPath = '/media/:id/:page/:kind'

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function publishing(db: DatabaseSync, storage: Storage, spool: string) {
  const admin = Router()
  const publicMedia = Router()
  const kick = createProcessor(db, storage, spool)
  kick()

  async function servePage(req: Request, res: Response, preview: boolean) {
    const { id, kind } = req.params
    const page = Number(req.params.page)
    if (typeof id !== 'string' || (kind !== 'page' && kind !== 'thumb') || !Number.isInteger(page) || page < 1) {
      res.sendStatus(404)
      return
    }
    const allowed = preview
      ? db.prepare("SELECT 1 FROM revisions WHERE id = ? AND status = 'ready' AND page_count >= ?").get(id, page)
      : db.prepare(`
        SELECT 1 FROM issue_releases JOIN issues ON issues.id = issue_releases.issue_id
        JOIN revisions ON revisions.id = issue_releases.revision_id
        WHERE revisions.id = ? AND issues.published_at IS NOT NULL AND revisions.page_count >= ?
      `).get(id, page)
    if (!allowed) {
      res.sendStatus(404)
      return
    }

    const abort = new AbortController()
    const cancel = () => abort.abort()
    res.once('close', cancel)
    try {
      const { body, length } = await storage.get(pageKey(id, page, kind), abort.signal)
      res.set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      if (length !== undefined) res.set('Content-Length', String(length))
      await pipeline(body, res, { signal: abort.signal })
    } catch (error) {
      if (!abort.signal.aborted) console.error('Page delivery failed for ' + id, error)
      if (!res.headersSent && !res.destroyed) res.sendStatus(502)
    } finally {
      res.off('close', cancel)
    }
  }

  publicMedia.get(mediaPath, (req, res) => servePage(req, res, false))
  admin.get(mediaPath, (req, res) => servePage(req, res, true))

  admin.get('/revisions', (_, res) => {
    const rows = db.prepare(`
      SELECT r.id, r.issue_date AS date, r.status, r.page_count AS pageCount, r.pages_done AS pagesDone, r.error,
      CASE WHEN i.published_at IS NOT NULL THEN 1 ELSE 0 END AS published
      FROM revisions r LEFT JOIN issue_releases ir ON ir.revision_id = r.id
      LEFT JOIN issues i ON i.id = ir.issue_id
      ORDER BY r.issue_date DESC, r.rowid DESC
    `).all()
    res.json(rows.map(row => ({ ...row, published: Boolean(row.published) }) as Revision))
  })

  let uploading = false
  admin.put('/uploads/:date', async (req, res) => {
    const date = req.params.date
    if (!validDate(date)) {
      res.status(400).json({ error: 'Enter a valid publication date.' })
      return
    }
    if (!req.is('application/pdf')) {
      res.status(415).json({ error: 'Select a PDF file.' })
      return
    }
    if (Number(req.get('Content-Length')) > MAX_PDF_BYTES) {
      res.status(413).json({ error: 'The PDF exceeds 64 MB.' })
      return
    }
    if (uploading) {
      res.status(409).json({ error: 'An upload is already in progress.' })
      return
    }

    uploading = true
    const id = randomUUID()
    const folder = join(spool, id)
    const source = join(folder, 'source.pdf')
    let queued = false
    let bytes = 0
    try {
      await mkdir(folder, { recursive: true })
      const limit = new Transform({
        transform(chunk: Buffer, _, done) {
          bytes += chunk.length
          if (bytes > MAX_PDF_BYTES) done(new Error('Upload exceeds the file size limit'))
          else done(null, chunk)
        }
      })
      await pipeline(req, limit, createWriteStream(source, { flags: 'wx' }))
      const file = await open(source)
      const header = Buffer.alloc(5)
      try {
        await file.read(header, 0, header.length, 0)
      } finally {
        await file.close()
      }
      if (header.toString('ascii') !== '%PDF-') {
        res.status(400).json({ error: 'The uploaded file is not a PDF.' })
        return
      }

      db.prepare("INSERT INTO revisions (id, issue_date, status) VALUES (?, ?, 'queued')").run(id, date)
      queued = true
      res.status(202).json({ id })
      kick()
    } finally {
      uploading = false
      if (!queued) {
        await rm(source, { force: true }).catch(console.error)
        await rmdir(folder).catch(() => {})
      }
    }
  })

  admin.post('/revisions/:id/retry', (req, res) => {
    const result = db.prepare("UPDATE revisions SET status = 'queued', error = NULL WHERE id = ? AND status = 'failed'")
      .run(req.params.id)
    if (!result.changes) {
      res.status(409).json({ error: 'Only failed revisions can be retried.' })
      return
    }
    res.status(202).json({ ok: true })
    kick()
  })

  admin.post('/revisions/:id/publish', (req, res) => {
    const id = req.params.id
    const revision = db.prepare("SELECT issue_date, page_count FROM revisions WHERE id = ? AND status = 'ready'").get(id)
    if (!revision) {
      res.status(409).json({ error: 'Wait until all pages are ready for review.' })
      return
    }

    db.exec('BEGIN IMMEDIATE')
    try {
      const issue = db.prepare(`
        INSERT INTO issues (issue_date, published_at) VALUES (?, ?)
        ON CONFLICT(issue_date) DO UPDATE SET published_at = excluded.published_at
        RETURNING id
      `).get(revision.issue_date, new Date().toISOString())!
      db.prepare('DELETE FROM pages WHERE issue_id = ?').run(issue.id)
      const insertPage = db.prepare('INSERT INTO pages (issue_id, position, image_url) VALUES (?, ?, ?)')
      for (let page = 1; page <= Number(revision.page_count); page++) {
        insertPage.run(issue.id, page, '/media/' + id + '/' + page + '/page')
      }
      db.prepare(`
        INSERT INTO issue_releases (issue_id, revision_id) VALUES (?, ?)
        ON CONFLICT(issue_id) DO UPDATE SET revision_id = excluded.revision_id
      `).run(issue.id, id)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    res.json({ ok: true })
  })

  admin.post('/revisions/:id/unpublish', (req, res) => {
    const result = db.prepare(`
      UPDATE issues SET published_at = NULL
      WHERE published_at IS NOT NULL AND id = (SELECT issue_id FROM issue_releases WHERE revision_id = ?)
    `).run(req.params.id)
    if (!result.changes) {
      res.status(409).json({ error: 'This revision is no longer published.' })
      return
    }
    res.json({ ok: true })
  })

  return { admin, publicMedia }
}
