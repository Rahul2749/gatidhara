import { execFile } from 'node:child_process'
import { mkdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import type { Storage } from './storage.ts'

const run = promisify(execFile)
const maxPages = 40
const commandOptions = { timeout: 45_000, windowsHide: true, env: { ...process.env, LC_ALL: 'C' } }

class InvalidPdf extends Error {}

export function pageKey(id: string, page: number, kind: 'page' | 'thumb') {
  return id + '/' + kind + '-' + page + '.jpg'
}

export function createProcessor(db: DatabaseSync, storage: Storage, spool: string) {
  db.exec("UPDATE revisions SET status = 'queued' WHERE status = 'processing'")
  let busy = false

  async function processPdf(id: string) {
    const folder = join(spool, id)
    const source = join(folder, 'source.pdf')
    let info: string
    try {
      info = (await run('pdfinfo', [source], commandOptions)).stdout
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new InvalidPdf('Install Poppler and add pdfinfo and pdftoppm to PATH.')
      throw new InvalidPdf('This PDF could not be opened. Check that it is intact and has no password.')
    }
    const pageCount = Number(info.match(/^Pages:\s+(\d+)/m)?.[1])
    if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > maxPages || /^Encrypted:\s+yes/m.test(info)) {
      throw new InvalidPdf('Upload an unencrypted PDF with 1 to ' + maxPages + ' pages.')
    }
    db.prepare('UPDATE revisions SET page_count = ?, pages_done = 0 WHERE id = ?').run(pageCount, id)
    await mkdir(folder, { recursive: true })

    for (let page = 1; page <= pageCount; page++) {
      for (const [kind, size] of [['page', '2600'], ['thumb', '350']] as const) {
        const prefix = join(folder, 'render')
        await run('pdftoppm', [
          '-f', String(page), '-l', String(page), '-singlefile', '-scale-to', size,
          '-jpeg', '-jpegopt', 'quality=86', source, prefix
        ], commandOptions)
        const rendered = prefix + '.jpg'
        const output = join(folder, kind + '-' + page + '.jpg')
        await rename(rendered, output)
        await storage.put(pageKey(id, page, kind), output, 'image/jpeg')
        await rm(output, { force: true })
      }
      db.prepare('UPDATE revisions SET pages_done = ? WHERE id = ?').run(page, id)
    }

    await storage.put(id + '/source.pdf', source, 'application/pdf')
    db.prepare("UPDATE revisions SET status = 'ready' WHERE id = ?").run(id)
    await rm(source, { force: true }).catch(console.error)
  }

  async function drain() {
    if (busy) return
    busy = true
    try {
      for (;;) {
        const next = db.prepare("SELECT id FROM revisions WHERE status = 'queued' ORDER BY rowid LIMIT 1").get()
        if (!next) return
        const id = String(next.id)
        db.prepare("UPDATE revisions SET status = 'processing', error = NULL WHERE id = ?").run(id)
        try {
          await processPdf(id)
        } catch (error) {
          if (!(error instanceof InvalidPdf)) console.error('PDF processing failed for ' + id, error)
          const message = error instanceof InvalidPdf ? error.message : 'Processing failed. Retry or upload a fresh PDF.'
          db.prepare("UPDATE revisions SET status = 'failed', error = ? WHERE id = ?").run(message, id)
        }
      }
    } finally {
      busy = false
    }
  }

  return () => { void drain().catch(console.error) }
}
