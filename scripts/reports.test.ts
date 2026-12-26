import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { articlePath, type Bulletin } from '../shared/article.ts'
import { openDatabase } from '../server/database.ts'
import { currentNews, refreshNews, sources } from '../server/daily.ts'
import { makeReporter, type Reporter } from '../server/reports.ts'

const now = Date.parse('2026-12-26T08:00:00Z')
const feed = sources.find(row => row.url.includes('state/maharashtra'))!
const news: Bulletin = {
  title: 'तुमसर में नगर परिषद के पुस्तकालय का समय बदला', topic: 'शिक्षा', area: 'तुमसर',
  publishedAt: new Date(now).toISOString(), url: new URL('/city/bhandara/library', feed.url).href,
  language: 'hi', source: 'Fixture'
}
const facts = [
  ['तुमसर नगर परिषद ने पुस्तकालय के समय में बदलाव मंजूर किया।',
    'नगर परिषद की बैठक में तुमसर के सार्वजनिक वाचनालय की समय सारिणी बदलने का प्रस्ताव मंजूर हुआ।'],
  ['केंद्र अब 6 बजे सुबह खुलकर रात 9 बजे तक चलेगा।',
    'पाठकों के लिए सुबह 6 से रात 9 बजे तक प्रवेश का समय तय किया गया है।'],
  ['प्रवेश के लिए पुराना सदस्यता कार्ड ही चलेगा।',
    'जिनके पास सदस्यता का पुराना कार्ड है, उन्हें नया कार्ड बनवाने की जरूरत नहीं है।'],
  ['केंद्र 12 जनवरी से नए समय पर काम करेगा।',
    'प्रशासन की सूचना के अनुसार नई व्यवस्था 12 जनवरी से प्रभाव में आएगी।'],
  ['अध्ययन कक्ष में 80 लोगों की जगह है।',
    'अध्ययन के लिए बनाए गए कक्ष में एक बार में 80 पाठकों के बैठने की व्यवस्था उपलब्ध है।'],
  ['परीक्षा की तैयारी करने वाले छात्रों ने अधिक समय की मांग की थी।',
    'प्रतियोगी परीक्षाओं की तैयारी में जुटे विद्यार्थियों ने वाचनालय को ज्यादा देर खोलने का अनुरोध किया था।']
].map(([fact, evidence]) => ({ fact, evidence }))
const text = facts.map(row => row.evidence).join(' ')
const report = {
  title: 'तुमसर का सार्वजनिक वाचनालय अब रात तक खुला रहेगा',
  summary: 'नगर परिषद ने छात्रों की मांग पर वाचनालय के लिए नई समय सारिणी को मंजूरी दी है।',
  paragraphs: [
    'तुमसर में 12 जनवरी से पाठक सुबह 6 बजे से रात 9 बजे तक सार्वजनिक पुस्तकालय में पढ़ सकेंगे। नगर परिषद ने इस बदलाव के प्रस्ताव को बैठक में स्वीकृति दी है।',
    'प्रतियोगी परीक्षाओं की तैयारी कर रहे छात्र पढ़ाई के लिए अधिक वक्त चाहते थे। उन्होंने इसके लिए पुस्तकालय खुलने की अवधि बढ़ाने की मांग रखी थी।',
    'वाचनालय में एक साथ 80 लोग अध्ययन कक्ष का उपयोग कर सकते हैं। पहले से पंजीकृत पाठक अपने मौजूदा सदस्यता कार्ड से ही प्रवेश पा सकेंगे। उन्हें इसके लिए दूसरा कार्ड नहीं बनवाना पड़ेगा।'
  ]
}
const checks = { neutral: true, complete: true, regional: true, original: true, supported: true }

test('the Hindi writer works only from facts and an independent request checks the record', async () => {
  const stages: string[] = []
  const writer = makeReporter([feed.url], async (stage, _, input) => {
    stages.push(stage)
    if (stage === 'evidence') return { facts }
    if (stage === 'report') {
      assert.deepEqual(input, { facts: facts.map(row => row.fact) })
      return report
    }
    assert.deepEqual(input, { record: { headline: news.title, text, publishedAt: news.publishedAt }, report })
    return checks
  })
  const output = await writer.write(news, text)
  assert.deepEqual(stages, ['evidence', 'report', 'review'])
  assert.equal(output?.body, report.paragraphs.join('\n\n'))
})

test('missing evidence, altered amounts, copied prose and a failed review leave only the brief', async () => {
  const write = (evidence: typeof facts, copy = report, review = checks) =>
    makeReporter([feed.url], async stage => stage === 'evidence' ? { facts: evidence } :
      stage === 'report' ? copy : review).write(news, text)
  assert.equal(await write(facts.slice(0, 3)), undefined)
  assert.equal(await write(facts, { ...report, title: 'भाजपा के प्रस्ताव पर तुमसर में बड़ा फैसला' }), undefined)
  assert.equal(await write([...facts.slice(1), { ...facts[0], evidence: 'यह वाक्य समाचार में शामिल नहीं है।' }]), undefined)
  assert.equal(await write(facts, { ...report, summary: report.summary + ' शुल्क 99 रुपये है।' }), undefined)
  assert.equal(await write(facts, { ...report, paragraphs: [facts[1].evidence, ...report.paragraphs] }), undefined)
  assert.equal(await write(facts, report, { ...checks, supported: false }), undefined)
  assert.equal(await write(facts, report, { ...checks, original: false }), undefined)
  assert.equal(await write(facts, report, { ...checks, neutral: false }), undefined)
  const thin = makeReporter([feed.url], async () => assert.fail('Thin input must not incur charges'))
  assert.equal(await thin.write(news, 'केवल शीर्षक।'), undefined)
})

function fixture() {
  const path = mkdtempSync(join(tmpdir(), 'hindi-desk-'))
  const db = openDatabase(path)
  const read = async (source: typeof feed) => {
    if (source.format !== 'rss') return '<script type="application/ld+json">{"@type":"NewsArticle"}</script>'
    if (source !== feed) return '<rss><channel><item><title>बादल</title></item></channel></rss>'
    return `<rss><channel><item><title>${news.title}</title><link>${news.url}</link>
      <pubDate>${new Date(now).toUTCString()}</pubDate><description><![CDATA[${text}]]></description></item></channel></rss>`
  }
  return {
    db, run: (writer: Reporter, minutes = 0) => refreshNews(db, now + minutes * 60000, read, undefined, [], writer),
    close: () => { db.close(); rmSync(path, { recursive: true, force: true }) }
  }
}

test('the scheduler publishes on the same site, respects the feed list and never replaces an editorial withdrawal', async () => {
  const { db, run, close } = fixture()
  try {
    let calls = 0
    const writer = makeReporter([], async stage => {
      calls++
      if (stage === 'evidence') return { facts }
      return stage === 'report' ? report : checks
    })
    await run(writer)
    assert.equal(calls, 0)
    assert.equal(currentNews(db, now)[0].articleSlug, undefined)
    writer.feeds.add(feed.url)
    await run(writer, 1)
    const story = currentNews(db, now)[0]
    assert(story.articleSlug && articlePath(story.articleSlug).startsWith('/news/'))
    assert.equal(story.title, report.title)
    assert.equal(story.summary, report.summary)
    const article = JSON.parse(String(db.prepare('SELECT live FROM articles WHERE slug = ?').get(story.articleSlug)?.live))
    assert.equal(article.dailyUrl, news.url)
    assert.equal(article.body, report.paragraphs.join('\n\n'))
    assert.match(article.author, /एआई/)
    await run(writer, 65)
    db.exec('UPDATE articles SET live = NULL')
    await run(writer, 126)
    assert.equal(currentNews(db, now)[0].articleSlug, undefined)
    assert.equal(calls, 3)
  } finally {
    close()
  }
})

test('provider failures use a bounded retry and preserve the summary', async () => {
  const { db, run, close } = fixture()
  try {
    let calls = 0
    const writer = makeReporter([feed.url], async () => { calls++; throw Error('offline') })
    for (const minutes of [0, 15, 61, 126]) await run(writer, minutes)
    assert.equal(calls, 2)
    assert(currentNews(db, now)[0].summary)
    assert.equal(currentNews(db, now)[0].articleSlug, undefined)
    assert.equal(db.prepare('SELECT count(*) AS total FROM articles').get()?.total, 0)
  } finally {
    close()
  }
})
