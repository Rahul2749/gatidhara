import { hindiBrief } from '../server/brief.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openDatabase } from '../server/database.ts'
import { currentNews, extract, refreshNews, selectNews, sources } from '../server/daily.ts'

const now = Date.parse('2026-12-26T18:00:00Z')
const site = 'https://www.bhaskarhindi.com'
function rss(...titles: string[]) {
  return '<rss><channel>' + titles.map(title => `<item><title><![CDATA[${title}]]></title>
    <link>${site}/city/mumbai/${encodeURIComponent(title)}</link>
    <pubDate>${new Date(now).toUTCString()}</pubDate></item>`).join('') + '</channel></rss>'
}

test('admit only recent regional news on the selected subjects with publisher links', () => {
  const source = sources.find(source => source.url.includes('state/maharashtra'))!
  const xml = rss('तुमसर में नई शिक्षा नीति पर बैठक', 'भंडारा में अदालत का फैसला', 'आज बारिश का अनुमान')
  const stories = extract(source, xml, now)
  assert.deepEqual(stories.map(item => item.topic), ['शिक्षा', 'कानून'])
  assert.equal(selectNews(stories.reverse(), [])[0].area, 'तुमसर')
  assert.equal(selectNews(stories, [stories[0]]).length, 1)
  assert.deepEqual(extract(source, xml.replaceAll(site, 'https://fake.example'), now), [])
  assert.deepEqual(extract(source, xml, now - 1), [])
  assert.deepEqual(extract(source, xml, now + 37 * 3600000), [])
  const lokmat = sources.find(source => source.url.endsWith('politics/'))!
  const block = (place: string) => JSON.stringify({
    '@type': 'NewsArticle', headline: 'निवडणूक निकाल आज जाहीर', datePublished: new Date(now),
    url: 'https://www.lokmat.com/' + place + '/elections/'
  })
  const page = '<script type="application/ld+json">[' + block('national') + ',' + block('nagpur') + ']</script>'
  assert.equal(extract(lokmat, page, now).length, 1)
})

test('automatic publishing caps the IST day, reserves a local slot and survives outages and restarts', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'daily-test-'))
  let db = openDatabase(folder)
  try {
    let local = false
    const read = async (source: typeof sources[number]) => {
      if (source.url.includes('city/bhandara') && local) return rss('तुमसर में स्कूल का उद्घाटन')
      if (source.url.includes('state/maharashtra')) return rss(
        'शिक्षा विभाग ने शुरू किया नया पाठ्यक्रम', 'हाईकोर्ट के आदेश पर सुनवाई',
        'विधानसभा में बजट पेश हुआ', 'नगर परिषद चुनाव की तारीख तय', 'छात्रवृत्ति आवेदन की अंतिम तिथि')
      if (source.format === 'rss') return '<rss><channel><item><title>अन्य समाचार</title></item></channel></rss>'
      return '<script type="application/ld+json">[{"@type":"NewsArticle"}]</script>'
    }
    await refreshNews(db, now, read)
    assert.equal(currentNews(db, now).length, 4)
    db.close()
    db = openDatabase(folder)
    local = true
    await refreshNews(db, now, read)
    const five = currentNews(db, now)
    assert.equal(five.length, 5)
    assert.equal(five[0].area, 'तुमसर')
    await refreshNews(db, now + 600000, read)
    assert.deepEqual(currentNews(db, now + 600000), five)
    // 18:00 UTC was 23:30 in India. An hour later a new edition can start.
    await refreshNews(db, now + 3600000, read)
    const next = currentNews(db, now + 3600000)
    assert.equal(next.length, 1)
    assert(!five.some(story => story.url === next[0].url))
    assert.deepEqual(currentNews(db, now + 49 * 3600000), [])
  } finally {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
})

test('Hindi briefs keep sentence boundaries, suppress markup and reject changed figures or parties', async () => {
  const title = 'शिक्षा विभाग की बैठक'
  const hi = 'भंडारा में शिक्षा विभाग ने ग्रामीण स्कूलों के लिए पुस्तकालय खोलने का प्रस्ताव रखा।'
  assert.equal(await hindiBrief(title, '<script>असुरक्षित सामग्री</script><p>' + hi + '</p>', 'hi'), hi)
  assert.equal(await hindiBrief(title, '<figure><img src="x"></figure>', 'hi'), undefined)
  const mr = 'जिल्ह्यातील २० शाळांना पुढील महिन्यापासून अनुदान मिळणार आहे.'
  const good = 'जिले के 20 स्कूलों को अगले महीने से अनुदान मिलेगा।'
  assert.equal(await hindiBrief(title, mr, 'mr', async () => good), good)
  assert.equal(await hindiBrief(title, mr, 'mr', async () => good.replace('20', '50')), undefined)
  assert.equal(await hindiBrief(title, 'मनसे नेत्यांनी या मुद्द्यावर जाहीर सभा घेतली आहे.', 'mr',
    async () => 'कांग्रेस नेताओं ने इस मुद्दे पर सार्वजनिक बैठक की।'), undefined)
})

test('backfill Marathi stories and reuse cached Hindi briefs without retaining the whole article', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'brief-test-'))
  const db = openDatabase(dir)
  try {
    const story = {
      '@type': 'NewsArticle', headline: 'तुमसरमध्ये शाळा सुरू होणार', datePublished: new Date(now),
      url: 'https://www.lokmat.com/bhandara/schools/'
    }
    let body = ''
    const read = async (source: typeof sources[number]) => {
      if (source.format === 'rss') return rss('अन्य विषयांवरील वार्ता')
      return '<script type="application/ld+json">' + JSON.stringify({ ...story, articleBody: body }) + '</script>'
    }
    let calls = 0
    const translation = 'तुमसर में नए स्कूल की कक्षाएँ सोमवार से शुरू होंगी।'
    const translate = async () => { calls++; return translation }
    await refreshNews(db, now, read, translate)
    assert.equal(currentNews(db, now)[0].summary, undefined)
    body = 'तुमसरमध्ये नवीन शाळेतील वर्ग सोमवारपासून सुरू होणार आहेत.'
    await refreshNews(db, now, read, translate)
    await refreshNews(db, now, read, translate)
    assert.equal(calls, 1)
    const stories = currentNews(db, now)
    assert.equal(stories.length, 1)
    assert.equal(stories[0].summary, translation)
    assert.equal(stories[0].url, story.url)
    assert(!JSON.stringify(stories).includes(body))
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('daily cards resolve only published articles and never import teasers or republish withdrawals', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'reader-test-'))
  const db = openDatabase(folder)
  try {
    const feed = sources.find(source => source.url.includes('state/maharashtra'))!
    const title = 'तुमसर में छात्रों के लिए नया वाचनालय'
    const paragraph = 'वाचनालय में स्कूली बच्चों के लिए अलग अध्ययन कक्ष और संदर्भ पुस्तकों की व्यवस्था की गई है।'
    const end = 'प्रतियोगी परीक्षाओं की तैयारी करने वाले छात्र भी शाम को यहाँ आकर पढ़ सकेंगे।'
    let field = 'description'
    const load = async (source: typeof sources[number]) => {
      if (source !== feed) return source.format === 'rss' ? rss('अलग विषय पर खबर') :
        '<script type="application/ld+json">[{"@type":"NewsArticle"}]</script>'
      return rss(title).replace('</item>', `<dc:creator>लेखक</dc:creator><${field}><![CDATA[
        <p>${paragraph}</p><script>alert(1)</script><p>${paragraph}</p><p>${paragraph}</p>
        <a href="https://invalid.example/">पढ़ें</a><p>${end}</p>]]></${field}></item>`)
    }
    const check = (allowed: string[]) => refreshNews(db, now, load, undefined, allowed)
    await check([feed.url])
    assert(!currentNews(db, now)[0].articleSlug)
    field = 'content:encoded'
    await check([])
    assert(!currentNews(db, now)[0].articleSlug)
    await check([feed.url])
    const [item] = currentNews(db, now)
    assert(item.articleSlug)
    const row = db.prepare('SELECT live FROM articles WHERE slug = ?').get(item.articleSlug)!
    const article = JSON.parse(String(row.live))
    assert.equal(article.dailyUrl, item.url)
    assert.equal(article.author, 'लेखक')
    assert(article.body.endsWith(end))
    assert(!/alert|https:|<script/.test(article.body))
    db.exec("UPDATE articles SET draft = json_set(draft, '$.title', 'मसौदा')")
    assert.equal(currentNews(db, now)[0].articleSlug, item.articleSlug)
    db.exec('UPDATE articles SET live = NULL')
    await check([feed.url])
    assert(!currentNews(db, now)[0].articleSlug)
    assert.equal(db.prepare('SELECT count(*) AS n FROM articles').get()?.n, 1)
  } finally {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
