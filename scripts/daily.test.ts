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
