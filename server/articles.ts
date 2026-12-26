import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { Router, json, raw, type Response } from 'express'
import sharp from 'sharp'
import { categories, type Article } from '../shared/article.ts'
import type { Storage } from './storage.ts'

function readDraft(value: unknown): Article | undefined {
  if (!value || typeof value !== 'object') return
  const data = value as Record<string, unknown>
  const limits = {
    title: 300, summary: 500, slug: 120, body: 100000, category: 60, author: 120,
    publishedAt: 30, image: 36, alt: 300, caption: 500, issue: 10
  }
  const result: Record<string, string> = {}
  for (const [key, limit] of Object.entries(limits)) {
    const field = data[key]
    if (typeof field !== 'string' || field.length > limit) return
    result[key] = field.trim()
  }
  if (!Number.isSafeInteger(data.page) || Number(data.page) < 1) return
  const article = { ...result, page: Number(data.page) } as Article
  if (data.dailyUrl) {
    if (typeof data.dailyUrl !== 'string' || data.dailyUrl.length > 1800 || !URL.canParse(data.dailyUrl)
      || new URL(data.dailyUrl).protocol !== 'https:') return
    article.dailyUrl = data.dailyUrl
  }
  if (!article.title || !categories.includes(article.category)
    || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}-]*$/u.test(article.slug)
    || !Number.isFinite(Date.parse(article.publishedAt))) return
  article.publishedAt = new Date(article.publishedAt).toISOString()
  return article
}

function parseArticle(row: Record<string, SQLOutputValue>): Article {
  return JSON.parse(String(row.live))
}

export function articles(db: DatabaseSync, storage: Storage, spool: string) {
  const admin = Router()
  const publicRoutes = Router()
  const pageExists = db.prepare(`SELECT 1 FROM issues JOIN pages ON issues.id = pages.issue_id
    WHERE published_at IS NOT NULL AND issue_date = ? AND position = ?`)

  function find(slug: string) {
    const row = db.prepare('SELECT live FROM articles WHERE slug = ? AND live IS NOT NULL').get(slug)
    return row && parseArticle(row)
  }

  publicRoutes.get('/api/articles', (req, res) => {
    const { category, issue, page, offset = '0' } = req.query
    const filters = ['live IS NOT NULL']
    const args: (string | number)[] = []
    if (typeof category === 'string' && category) {
      filters.push('category = ?')
      args.push(category)
    }
    if (typeof issue === 'string') {
      filters.push('edition = ? AND page = ?')
      args.push(issue, Number(page) || 0)
    }
    const limit = issue ? 100 : 15
    const rows = db.prepare(`SELECT json_remove(live, '$.body') AS live FROM articles
      WHERE ${filters.join(' AND ')} ORDER BY publication DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...args, limit + 1, Math.max(0, Math.min(1000000, Math.floor(Number(offset) || 0))))
    const topics = issue ? [] : db.prepare('SELECT DISTINCT category FROM articles WHERE live IS NOT NULL').all()
    res.set('Cache-Control', 'no-store').json({
      articles: rows.slice(0, limit).map(parseArticle),
      categories: categories.filter(name => topics.some(row => row.category === name)),
      more: rows.length > limit
    })
  })

  publicRoutes.get('/api/articles/:slug', (req, res) => {
    const article = find(req.params.slug)
    res.set('Cache-Control', 'no-store')
    if (article) res.json(article)
    else res.status(404).json({ error: 'Article unavailable.' })
  })

  admin.get('/articles', (_, res) => {
    res.json(db.prepare(`SELECT id, slug, json_extract(draft, '$.title') AS title,
      live IS NOT NULL AS published, draft IS NOT live AS changed FROM articles ORDER BY rowid DESC`).all())
  })
  admin.get('/articles/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM articles WHERE id = ?').get(req.params.id)
    if (!row) return res.sendStatus(404)
    res.json({ id: row.id, draft: JSON.parse(String(row.draft)), version: row.version, live: !!row.live })
  })
  admin.put('/articles/:id', json({ limit: '1mb' }), (req, res) => {
    const { id } = req.params
    const { action, version, draft } = req.body ?? {}
    const article = readDraft(draft)
    const current = db.prepare('SELECT slug, version, live FROM articles WHERE id = ?').get(id)
    function fail(error: string, status = 400) {
      res.status(status).json({ error })
    }
    if (!/^[a-f0-9-]{36}$/.test(id) || !article || !['save', 'publish', 'unpublish'].includes(action)) {
      return fail('शीर्षक, वेब पता, श्रेणी और तारीख जाँचें।')
    }
    if ((current?.version ?? 0) !== version) return fail('This draft changed. Reload before saving.', 409)
    if (current && current.slug !== article.slug) return fail('Saved URLs cannot change.')
    if (article.dailyUrl && !db.prepare('SELECT 1 FROM daily_news WHERE url = ?').get(article.dailyUrl)
      && db.prepare("SELECT json_extract(draft, '$.dailyUrl') AS url FROM articles WHERE id = ?").get(id)?.url !== article.dailyUrl) {
      return fail('कृपया सूची से खबर चुनें।')
    }
    if (db.prepare('SELECT 1 FROM articles WHERE slug = ? AND id != ?').get(article.slug, id)) {
      return fail('This URL is already taken.', 409)
    }
    if (article.image && !db.prepare('SELECT 1 FROM article_images WHERE id = ?').get(article.image)) {
      return fail('Upload a valid photo.')
    }
    const snapshot = JSON.stringify(article)
    let live = current?.live ?? null
    if (action === 'publish') {
      if (article.dailyUrl && db.prepare("SELECT 1 FROM articles WHERE json_extract(live, '$.dailyUrl') = ? AND id != ?")
        .get(article.dailyUrl, id)) return fail('इस खबर से एक प्रकाशित लेख पहले से जुड़ा है।', 409)
      if (!article.body || !article.author || (article.image && !article.alt)) {
        return fail('लेख, लेखक और तस्वीर का वैकल्पिक पाठ भरें।')
      }
      if (Date.parse(article.publishedAt) > Date.now()) return fail('Choose the current time or an earlier date.')
      if (article.issue && !pageExists.get(article.issue, article.page)) return fail('Choose a published issue and page.')
      live = snapshot
    }
    if (action === 'unpublish') live = null
    db.prepare(`INSERT INTO articles(id, slug, draft, live) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET draft = excluded.draft, live = excluded.live, version = version + 1`)
      .run(id, article.slug, snapshot, live)
    res.json({ id, draft: article, live: !!live, version: version + 1 })
  })

  let processing = false
  const upload = raw({ limit: '8mb', type: ['image/jpeg', 'image/png', 'image/webp'] })
  admin.post('/photos', (req, res, next) => {
    if (processing) return res.status(409).json({ error: 'Please retry after the current photo upload.' })
    processing = true
    res.once('close', () => { processing = false })
    next()
  }, upload, async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return res.status(415).json({ error: 'Choose JPEG, WebP or PNG.' })
    const id = randomUUID()
    const folder = join(spool, id)
    try {
      await mkdir(folder, { recursive: true })
      const image = sharp(req.body, { limitInputPixels: 25000000 }).autoOrient()
      const { format } = await image.metadata()
      if (!['jpeg', 'webp', 'png'].includes(format)) throw Error('Unsupported photo')
      for (const width of [480, 1440]) {
        const file = join(folder, width + '.webp')
        await image.clone().resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toFile(file)
        await storage.put('articles/' + id + '/' + width + '.webp', file, 'image/webp')
      }
      db.prepare('INSERT INTO article_images VALUES (?)').run(id)
      res.json({ id })
    } catch (error) {
      console.error('Photo upload failed', error)
      res.status(422).json({ error: 'Could not process photo. Check storage or try a smaller image (up to 25 MP).' })
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(console.error)
    }
  })

  async function photo(res: Response, id: string, size: string, preview: boolean) {
    const query = preview ? 'SELECT 1 FROM article_images WHERE id = ?' : 'SELECT 1 FROM articles WHERE image = ?'
    if (!['480', '1440'].includes(size) || !db.prepare(query).get(id)) return res.sendStatus(404)
    const abort = new AbortController()
    res.once('close', () => abort.abort())
    try {
      const file = await storage.get('articles/' + id + '/' + size + '.webp', abort.signal)
      res.type('image/webp').set('Cache-Control', preview ? 'private, no-store' : 'public, max-age=300')
      await pipeline(file.body, res, { signal: abort.signal })
    } catch {
      if (!res.headersSent && !res.destroyed) res.sendStatus(502)
    }
  }
  admin.get('/photos/:id/:size', (req, res) => photo(res, req.params.id, req.params.size, true))
  publicRoutes.get('/photos/:id/:size', (req, res) => photo(res, req.params.id, req.params.size, false))
  return { admin, publicRoutes, find }
}
