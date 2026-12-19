import express from 'express'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { openDatabase } from './database.ts'
import { adminAuth } from './auth.ts'
import { publishing } from './publishing.ts'
import { openStorage } from './storage.ts'
import type { Issue } from '../shared/issue.ts'

const production = process.argv.includes('--production')
const directory = resolve(process.env.DATA_DIR || 'data')
const db = openDatabase(directory)
const app = express()
app.disable('x-powered-by')
const publisher = publishing(db, openStorage(join(directory, 'media')), join(directory, 'uploads'))
app.use('/api/admin', adminAuth(db, production), publisher.admin)
app.use(publisher.publicMedia)
app.use('/media', (_, res) => res.sendStatus(404))
const samplePages = Array.from({ length: 6 }, (_, i) => '/sample/page-' + (i + 1) + '.jpg')
const sampleThumbs = samplePages.map(page => page.replace('/page-', '/thumb-'))
if (!production) app.use('/sample', express.static('data/sample'))

app.get('/api/health', (_, res) => {
  db.prepare('SELECT 1').get()
  res.json({ ok: true })
})
app.get('/api/issues', (_, res) => {
  res.set('Cache-Control', 'no-store')
  const rows = db.prepare(`
    SELECT issue_date, image_url, position, revision_id
    FROM issues JOIN pages ON issues.id = pages.issue_id
    LEFT JOIN issue_releases ON issue_releases.issue_id = issues.id
    WHERE published_at IS NOT NULL ORDER BY issue_date DESC, position
  `).all()
  const issues: Issue[] = []
  for (const row of rows) {
    const date = String(row.issue_date)
    if (issues.at(-1)?.date !== date) issues.push({ date, pages: [], thumbnails: row.revision_id ? [] : undefined })
    const issue = issues.at(-1)!
    issue.pages.push(String(row.image_url))
    issue.thumbnails?.push('/media/' + row.revision_id + '/' + row.position + '/thumb')
  }
  if (!production && !issues.length && !db.prepare('SELECT 1 FROM revisions LIMIT 1').get()
    && samplePages.every(url => existsSync('data' + url))) {
    const thumbnails = sampleThumbs.every(url => existsSync('data' + url)) ? sampleThumbs : undefined
    issues.push({ date: '2026-12-13', pages: samplePages, thumbnails, sample: true })
  }
  res.json(issues)
})
app.use('/api', (_, res) => res.status(404).json({ error: 'Unknown endpoint' }))
app.use('/api', ((error, _req, res, next) => {
  if (res.headersSent || res.destroyed) return next(error)
  const status = error.status === 413 ? 413 : error.status === 400 ? 400 : 500
  if (status === 500) console.error('API error', error)
  res.status(status).json({ error: status === 500 ? 'Something went wrong. Try again.' : 'The request could not be read.' })
}) satisfies express.ErrorRequestHandler)
if (production) {
  app.use(express.static('dist'))
  app.get(['/', '/archive', '/admin', '/read/:date/:page'], (_, res) => {
    res.sendFile(resolve('dist/index.html'))
  })
} else {
  const { createServer } = await import('vite')
  const vite = await createServer({ configLoader: 'runner', server: { middlewareMode: true, hmr: false, ws: false } })
  app.use(vite.middlewares)
}
const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
app.listen(port, host, error => {
  if (error) {
    console.error('Gatidhara could not listen on port ' + port + '.', error)
    process.exit(1)
  }
  console.log(`Gatidhara running at http://${host}:${port}`)
})
