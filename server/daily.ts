import { XMLParser } from 'fast-xml-parser'
import { randomUUID } from 'node:crypto'
import { convert } from 'html-to-text'
import type { DatabaseSync } from 'node:sqlite'
import type { Article, Bulletin } from '../shared/article.ts'
import { hindiBrief, translateMarathi } from './brief.ts'
import { configuredReporter, type Reporter } from './reports.ts'

const hour = 3600000
const ist = (now: number) => new Date(now + 5.5 * hour).toISOString()
const district = 'भंडारा'
const state = 'महाराष्ट्र'
type Source = {
  name: string
  language: Bulletin['language']
  area: typeof district | typeof state
  url: string
  format: 'rss' | 'jsonld'
}

const bhaskar = 'https://www.bhaskarhindi.com/category/'
const samvad = 'https://www.mahasamvad.in/'
const lokmat = 'https://www.lokmat.com/'
export const sources: Source[] = [
  { name: 'भास्कर हिंदी', language: 'hi', area: district, url: bhaskar + 'city/bhandara/google_feeds.xml', format: 'rss' },
  { name: 'लोकमत', language: 'mr', area: district, url: lokmat + 'bhandara/', format: 'jsonld' },
  { name: 'महासंवाद', language: 'mr', area: district,
    url: samvad + 'category/जिल्हा-वार्ता/नागपूर-विभाग/भंडारा/feed/', format: 'rss' },
  { name: 'भास्कर हिंदी', language: 'hi', area: state, url: bhaskar + 'state/maharashtra/google_feeds.xml', format: 'rss' },
  { name: 'महासंवाद', language: 'mr', area: state, url: samvad + 'feed/', format: 'rss' },
  { name: 'लोकमत', language: 'mr', area: state, url: lokmat + 'maharashtra/', format: 'jsonld' },
  { name: 'लोकमत', language: 'mr', area: state, url: lokmat + 'politics/', format: 'jsonld' },
  { name: 'लोकमत', language: 'mr', area: state, url: lokmat + 'education/', format: 'jsonld' }
]

// Keep feed markup out of the presentation layer.
const parser = new XMLParser({ parseTagValue: false, processEntities: false })
function metadata(source: Source, text: string) {
  if (source.format === 'rss') {
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('Unexpected XML declarations')
    const items = parser.parse(text).rss?.channel?.item
    if (!items) throw Error('Missing RSS items')
    return [items].flat().map(item => ({
      title: item.title, url: item.link, date: item.pubDate, body: item['content:encoded'] || item.description,
      fullText: item['content:encoded'], author: item['dc:creator']
    }))
  }
  const items = []
  for (const match of text.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!match[1].includes('NewsArticle')) continue
    try {
      for (const row of [JSON.parse(match[1])].flat()) {
        if (row?.['@type'] === 'NewsArticle') {
          items.push({ title: row.headline, url: row.url, date: row.datePublished, body: row.articleBody || row.description,
            fullText: row.articleBody, author: row.author?.name })
        }
      }
    } catch { /* Another metadata block may still be usable. */ }
  }
  if (!items.length) throw Error('Missing article metadata')
  return items
}

function topicOf(title: string): Bulletin['topic'] | undefined {
  if (/शिक्ष|छात्र|विद्यार्|शाळ|स्कूल|विद्यालय|महाविद्याल|विद्यापीठ|यूनिवर्सिटी|कॉलेज|परीक्षा|छात्रवृत्ति|शिष्यवृत्ती|पाठ्यक्रम|अभ्यासक्रम|आंगनवाड़ी|अंगणवाडी|पुस्तकालय|ग्रंथालय|\b(?:NEET|CET|JEE|SSC|HSC)\b/iu.test(title)) return 'शिक्षा'
  if (/कानून|कायदा|कायद्या|कायदे|विधेयक|अधिनियम|अध्यादेश|न्यायालय|हाईकोर्ट|हायकोर्ट|सुप्रीम कोर्ट|अदालत|न्यायपीठ|जनहित याचिका|अधिसूचना|संविधान|शासन निर्णय|सरकारी आदेश|नियमावली|धोरण|आरक्षण/.test(title)) return 'कानून'
  if (/राजकारण|राजनीति|राजकीय|चुनाव|निवडण|मतदान|मतदार|विधानसभा|विधान परिषद|लोकसभा|राज्यसभा|विधायक|आमदार|सांसद|खासदार|मुख्यमंत्री|मंत्रिमंडल|मंत्रिमंडळ|मंत्रीमंडळ|विपक्ष|विरोधी पक्ष|ग्रामपंचायत|नगरपरिषद|नगर परिषद|महापालिका|भाजप|कांग्रेस|काँग्रेस|राकांपा|राष्ट्रवादी|शिवसेना|मनसे|पक्षाध्यक्ष|महायुती|महाविकास आघाडी|राज ठाकरे|उद्धव ठाकरे/.test(title)) return 'राजनीति'
}

type FeedText = { body: string; fullText?: string; author?: string }

export function extract(source: Source, text: string, now: number, bodies?: Map<string, FeedText>): Bulletin[] {
  const stories: Bulletin[] = []
  for (const row of metadata(source, text)) {
    if (typeof row.title !== 'string' || typeof row.url !== 'string' || typeof row.date !== 'string') continue
    const title = row.title.replace(/&#(\d{1,6});/g, (_, code) => String.fromCodePoint(Number(code)))
      .replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&nbsp;', ' ').replace(/\s+/g, ' ').trim()
    if (title.length < 12 || title.length > 280 || /[<>]|news live|live updates|खूनी|हत्या|बलात्कार|जुआ|सट्टेबाजी|कॅसिनो/i.test(title)) continue
    const published = Date.parse(row.date)
    if (!Number.isFinite(published) || published > now || now - published > 36 * hour) continue
    if (!URL.canParse(row.url)) continue
    const url = new URL(row.url)
    if (url.protocol !== 'https:' || url.host !== new URL(source.url).host || url.username || url.password
      || url.pathname === '/' || url.href.length > 1800) continue
    url.hash = ''
    url.search = ''
    const tumsar = /तुमसर|तुमसऱ|तुमसार|तुम्सर|\btumsar\b/i.test(title + ' ' + url.pathname)
    const local = /भंडारा|भंडाऱ|भण्डारा|\bbhandara\b/i.test(title + ' ' + url.pathname)
    if (source.format === 'jsonld' && !tumsar && !local) {
      // Lokmat also places national and international reports on its topical pages.
      if (!/^\/(maharashtra|mumbai|nagpur|pune|sangli|satara|nashik|thane|amravati|kolhapur|wardha|gondia|chandrapur|gadchiroli|jalgaon|solapur|akola|yavatmal|raigad|latur|chhatrapati-sambhajinagar)\//.test(url.pathname)
        && !/महाराष्ट्र|विदर्भ|मुंबई|नागपूर|पुणे/.test(title)) continue
    }
    const topic = topicOf(title)
    if (!topic) continue
    if (typeof row.body === 'string' && row.body.trim()) {
      bodies?.set(url.href, { body: row.body, fullText: row.fullText, author: row.author })
    }
    stories.push({ title, url: url.href, publishedAt: new Date(published).toISOString(),
      source: source.name, language: source.language, area: tumsar ? 'तुमसर' : local ? district : source.area, topic })
  }
  return stories
}

function same(a: Bulletin, b: Bulletin) {
  if (a.url === b.url) return true
  const tokens = (title: string) => new Set(title.normalize().toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]+/gu))
  const left = tokens(a.title)
  const right = tokens(b.title)
  const matches = [...left].filter(word => right.has(word)).length
  return matches > 0 && matches >= .65 * Math.min(left.size, right.size)
}

function priority(item: Bulletin) {
  return item.area === 'तुमसर' ? 100 : item.area === district ? 50 : 0
}

export function selectNews(candidates: Bulletin[], previous: Bulletin[]) {
  const selected: Bulletin[] = []
  const pool = [...candidates].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
  while (selected.length < 5) {
    function score(item: Bulletin) {
      const newTopic = selected.every(other => other.topic !== item.topic)
      const newSource = selected.every(other => other.source !== item.source)
      return priority(item) + (newTopic ? 10 : 0) + (newSource ? 6 : 0) + (item.language === 'hi' ? 1 : 0)
    }
    const next = pool.filter(item => ![...previous, ...selected].some(other => same(item, other)))
      .sort((a, b) => score(b) - score(a))[0]
    if (!next) break
    selected.push(next)
  }
  return selected
}

async function download(source: Source) {
  const response = await fetch(source.url, {
    headers: { 'User-Agent': 'Gatidhara/1.0 (+https://gatidhara.thegdnews.com)' },
    signal: AbortSignal.timeout(15000), redirect: 'error'
  })
  if (!response.ok || !response.body) throw Error('HTTP ' + response.status)
  let size = 0
  const chunks: Uint8Array[] = []
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 2000000) throw Error('Feed too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function currentNews(db: DatabaseSync, now: number) {
  const day = ist(now).slice(0, 10)
  const rows = db.prepare(`SELECT headline, slug, json_extract(live, '$.title') AS title,
    json_extract(live, '$.author') AS byline,
    json_extract(live, '$.summary') AS summary FROM daily_news
    LEFT JOIN articles ON json_extract(articles.live, '$.dailyUrl') = daily_news.url
    WHERE day = (SELECT MAX(day) FROM daily_news WHERE day <= ?) ORDER BY daily_news.rowid`).all(day)
  return rows
    .map(row => {
      const item = JSON.parse(String(row.headline)) as Bulletin
      if (row.slug) {
        item.articleSlug = String(row.slug)
        if (row.byline === 'एआई से तैयार रिपोर्ट') item.language = 'hi'
        item.title = String(row.title)
        item.summary = String(row.summary || item.summary || '')
      }
      return item
    })
    .filter(item => now - Date.parse(item.publishedAt) <= 48 * hour)
    .sort((a, b) => priority(b) - priority(a) || b.publishedAt.localeCompare(a.publishedAt))
}

// Only feeds explicitly licensed for full publication can supply an automatic reader.
function publishFullStory(db: DatabaseSync, story: Bulletin, text: FeedText) {
  if (!text.fullText || typeof text.fullText !== 'string' || text.fullText.length > 100000) return
  const body = convert(text.fullText, {
    wordwrap: false,
    selectors: ['img', 'figure', 'nav', 'aside', 'footer', 'iframe', 'script', 'style'].map(selector =>
      ({ selector, format: 'skip' })).concat([{ selector: 'a', format: 'inline' }])
  }).trim()
  if (body.length < 250 || /(?:…|\.{3}|read more|आगे पढ़ें|पुढे वाचा)\s*$/i.test(body)) return
  publishStory(db, story, {
    title: story.title, body, summary: story.summary || '',
    author: typeof text.author === 'string' ? text.author.trim().slice(0, 120) : ''
  })
}

function publishStory(db: DatabaseSync, story: Bulletin, copy: Pick<Article, 'title' | 'body' | 'summary' | 'author'>) {
  // A draft, edit or withdrawal made during generation takes precedence.
  if (db.prepare("SELECT 1 FROM articles WHERE json_extract(draft, '$.dailyUrl') = ?").get(story.url)) return false
  const id = randomUUID()
  const article: Article = {
    ...copy, dailyUrl: story.url, slug: 'daily-' + id, publishedAt: story.publishedAt,
    category: story.topic,
    image: '', alt: '', caption: '', issue: '', page: 1
  }
  const snapshot = JSON.stringify(article)
  return db.prepare('INSERT OR IGNORE INTO articles (id, slug, draft, live) VALUES (?, ?, ?, ?)')
    .run(id, article.slug, snapshot, snapshot).changes === 1
}

function canReport(db: DatabaseSync, url: string, now: number) {
  const last = db.prepare('SELECT * FROM daily_reports WHERE url = ?').get(url)
  if (last && (Number(last.attempts) >= 2 || !['retry', 'writing'].includes(String(last.status))
    || now - Number(last.attempted_at) < hour)) return false
  return !db.prepare("SELECT 1 FROM articles WHERE json_extract(draft, '$.dailyUrl') = ?").get(url)
}

async function reportStory(db: DatabaseSync, now: number, story: Bulletin, body: string, reporter: Reporter) {
  if (!canReport(db, story.url, now) || Date.parse(story.publishedAt) < now - 36 * hour) return
  db.prepare(`INSERT INTO daily_reports(url, status, attempted_at) VALUES (?, 'writing', ?)
    ON CONFLICT(url) DO UPDATE SET status = 'writing', attempted_at = excluded.attempted_at, attempts = attempts + 1`)
    .run(story.url, now)
  const finish = db.prepare('UPDATE daily_reports SET status = ? WHERE url = ?')
  try {
    const copy = await reporter.write(story, body)
    const published = copy && publishStory(db, story, { ...copy, author: 'एआई से तैयार रिपोर्ट' })
    finish.run(published ? 'published' : 'skipped', story.url)
    console.info('Hindi report:', published ? 'published' : 'skipped', story.topic)
  } catch (error) {
    finish.run('retry', story.url)
    console.warn('Hindi report:', error instanceof Error ? error.message : 'Generation failed')
  }
}

export async function refreshNews(db: DatabaseSync, now = Date.now(), load = download, translate = translateMarathi,
  licensedFeeds = (process.env.DAILY_FULL_TEXT_FEEDS || '').split(',').map(url => url.trim()).filter(Boolean),
  reporter: Reporter | undefined = configuredReporter()) {
  const day = ist(now).slice(0, 10)
  const published = db.prepare('SELECT headline FROM daily_news WHERE day = ?').all(day)
    .map(row => JSON.parse(String(row.headline)) as Bulletin)
  // Editions saved before summaries were introduced also need their original feed text.
  const pending = currentNews(db, now).some(item => {
    if (!item.summary) return true
    if (item.articleSlug || !canReport(db, item.url, now)) return false
    const host = new URL(item.url).host
    return sources.some(feed => (licensedFeeds.includes(feed.url) || reporter?.feeds.has(feed.url))
      && new URL(feed.url).host === host)
  })
  if (published.length >= 5 && !pending) return
  const localOnly = published.length === 4 && published.every(item => item.area === state) && !pending
  const cutoff = ist(now - 7 * 24 * hour).slice(0, 10)
  const previous = db.prepare('SELECT headline FROM daily_news WHERE day < ? AND day >= ?').all(day, cutoff)
    .map(row => JSON.parse(String(row.headline)) as Bulletin)
  const candidates: Bulletin[] = []
  const bodies = new Map<string, FeedText>()
  const authorized = new Map<string, FeedText>()
  const reporting = new Map<string, string>()
  for (const source of sources) {
    if (localOnly && source.area === state) continue
    try {
      const batch = new Map<string, FeedText>()
      candidates.push(...extract(source, await load(source), now, batch))
      for (const [url, text] of batch) {
        bodies.set(url, text)
        if (reporter?.feeds.has(source.url)) reporting.set(url, text.body)
        if (licensedFeeds.includes(source.url) && text.fullText) authorized.set(url, text)
      }
    } catch (error) {
      console.warn('Daily news:', source.url, error instanceof Error ? error.message : 'Source unavailable')
    }
  }
  if (!candidates.length) return
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = db.prepare('SELECT headline FROM daily_news WHERE day = ?').all(day)
      .map(row => JSON.parse(String(row.headline)) as Bulletin)
    // Keep one slot open for later district reporting when the morning feeds are statewide.
    const additions = selectNews(candidates, [...previous, ...existing])
      .slice(0, 5 - existing.length)
    if (existing.length + additions.length === 5 && [...existing, ...additions].every(item => item.area === state)) {
      additions.pop()
    }
    const insert = db.prepare('INSERT OR IGNORE INTO daily_news VALUES (?, ?, ?)')
    for (const item of additions) insert.run(item.url, day, JSON.stringify(item))
    db.prepare('DELETE FROM daily_news WHERE day < ?').run(cutoff)
    db.exec('COMMIT')
    console.info('Daily news:', day, existing.length + additions.length, 'headlines')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  // Never hold a write lock during a translation request. A failed story can retry next hour.
  const update = db.prepare(`UPDATE daily_news SET headline = json_set(headline, '$.summary', ?)
    WHERE url = ? AND json_extract(headline, '$.summary') IS NULL`)
  for (const story of currentNews(db, now)) {
    if (story.articleSlug) continue
    const body = bodies.get(story.url)?.body
    if (story.summary || !body) continue
    try {
      const summary = await hindiBrief(story.title, body, story.language, translate)
      if (summary) update.run(summary, story.url)
    } catch (error) {
      console.warn('Hindi brief:', error instanceof Error ? error.message : 'Translation unavailable')
    }
  }
  for (const story of currentNews(db, now)) {
    if (story.articleSlug) continue
    const input = reporting.get(story.url)
    if (reporter && input) {
      await reportStory(db, now, story, input, reporter)
      continue
    }
    const text = authorized.get(story.url)
    if (text) publishFullStory(db, story, text)
  }
}

export function startDailyNews(db: DatabaseSync) {
  async function tick() {
    try {
      await refreshNews(db)
    } catch (error) {
      console.error('Daily news refresh failed', error)
    } finally {
      setTimeout(tick, hour).unref()
    }
  }
  void tick()
}
