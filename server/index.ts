import express from 'express'
import { existsSync, readFileSync } from 'node:fs'
import { articles } from './articles.ts'
import { currentNews, startDailyNews } from './daily.ts'
import { articlePath } from '../shared/article.ts'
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
const storage = openStorage(join(directory, 'media'))
const publisher = publishing(db, storage, join(directory, 'uploads'))
const news = articles(db, storage, join(directory, 'photos'))
app.use('/api/admin', adminAuth(db, production), publisher.admin, news.admin)
app.use(news.publicRoutes)
app.get('/api/daily-news', (_, res) => {
  const items = currentNews(db, Date.now()).map(({ source, ...story }) => story)
  res.set('Cache-Control', 'public, max-age=30').json(items)
})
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
  res.status(status).json({ error: status === 500 ? 'Something went wrong. Try again.'
    : status === 413 ? 'Upload exceeds the size limit.' : 'The request could not be read.' })
}) satisfies express.ErrorRequestHandler)
if (production) {
  app.use(express.static('dist'))
  const shell = readFileSync('dist/index.html', 'utf8')
  app.get('/news/:slug', (req, res) => {
    const article = news.find(req.params.slug)
    res.set('Cache-Control', 'no-store')
    if (!article) return res.status(404).send('लेख उपलब्ध नहीं है। <a href="/">मुख्य पृष्ठ</a>')
    const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    const title = escape(article.title)
    const meta = `<title>${title} | गतिधारा</title>
      <link rel="canonical" href="${articlePath(article.slug)}">
      <meta name="description" content="${escape((article.summary || article.body).slice(0, 160))}">
      <meta property="og:title" content="${title}">
      <meta property="og:type" content="article">
      <meta property="article:published_time" content="${article.publishedAt}">
      ${article.image ? '<meta property="og:image" content="/photos/' + article.image + '/1440">' : ''}`
    const content = `<article lang="hi"><h1>${title}</h1>${escape(article.author)}
      <p style="white-space:pre-line">${escape(article.body)}</p></article>`
    res.send(shell.replace(/<title>.*?<\/title>/, () => meta)
      .replace('<div id="root"></div>', () => '<div id="root">' + content + '</div>'))
  })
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
  if (process.env.DAILY_NEWS !== 'off') startDailyNews(db)
})
