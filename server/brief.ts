// Feed text is untrusted. Keep complete sentences and discard layout, bylines and promotions.
function clean(value: string) {
  return value.slice(0, 30000)
    .replace(/<(script|style|figure)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]{1,2000}>/g, ' ')
    .replace(/&#(\d{1,6});/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(?:amp|nbsp|quot|lt|gt|apos);/gi, ' ')
    .replace(/\s+/g, ' ').replace(/\s+([,।])/g, '$1').trim()
    .replace(/^.{0,55}(?:डिजिटल डेस्क|डिजिटल भास्कर)[^।]{0,32}?\.\s*/u, '')
    .replace(/^.{0,28}दि\.\s*[\d०-९]+\s*(?:\([^)]{1,35}\))?\s*[:–-]\s*/u, '')
    .replace(/^[a-zA-Z][^\u0900-\u097f]{0,100}:\s*/, '')
}

function tokens(text: string) {
  return new Set(text.match(/[\p{L}\p{N}][\p{M}\p{N}\p{L}]+/gu)?.filter(word => word.length >= 4))
}

export function selectSentences(title: string, body: string) {
  const words = tokens(title)
  const parts = clean(body).split(/(?<=[।!?])\s*|(?<!डॉ|दि|प्रा|श्री|अॅड)\.(?!\p{N})\s*/u)
  const candidates = []
  for (const [index, part] of parts.slice(0, 20).entries()) {
    const sentence = part.trim().replace(/[।.!?]+$/, '')
    if (sentence.length < 38 || sentence.length > 280 || !/[अ-ह]/.test(sentence)
      || /https?:|www\.|\[|\]|[<>]|यह भी पढ़ें|हेही वाचा|लोकमत|महासंवाद|भास्कर हिंदी|फॉलो करें|subscribe|click here/i.test(sentence)
      || sentence === title || /[“”"]/.test(sentence)
      || /^(?:इन तमाम|इसी बीच|इस बीच|अशातच|यातून|दरम्यान|इसी कड़ी में)|चर्चेत आहेत$/.test(sentence)) continue
    const overlap = [...tokens(sentence)].filter(word => words.has(word)).length
    const score = Math.min(5, overlap) * 3 + (index === 0 ? 2 : 0) + (/\p{N}/u.test(sentence) ? 2 : 0) - index * .4
    candidates.push({ sentence, score, index })
  }
  const ranked = candidates.sort((a, b) => b.score - a.score)
  const best = ranked[0]
  if (!best) return []
  const second = ranked.find(row => row.sentence !== best.sentence && row.sentence.length + best.sentence.length <= 215
    && Math.abs(row.index - best.index) === 1)
  const selected = second ? [best, second] : [best]
  return selected.sort((a, b) => a.index - b.index).map(row => row.sentence + '।')
}

function numbers(s: string) {
  return s.replace(/[०-९]/g, n => String(n.charCodeAt(0) - 0x0966)).match(/\d+/g)?.join(',') ?? ''
}

export function partyNames(text: string) {
  return [...text.matchAll(/काँग्रेस|कांग्रेस|मनसे|भाजपा?|शिवसेना|राष्ट्रवादी|राकांपा|महायुती|महाविकास आघाडी/g)]
    .map(match => match[0].replace('काँग्रेस', 'कांग्रेस').replace('भाजपा', 'भाजप'))
}

function parties(text: string) {
  return partyNames(text).sort().join(',')
}

function chunks(sentence: string) {
  const parts: string[] = []
  let part = ''
  for (const word of sentence.split(' ')) {
    if (Buffer.byteLength(part + ' ' + word) > 500) {
      if (!part) throw Error('Translation input too long')
      parts.push(part)
      part = ''
    }
    part = part ? part + ' ' + word : word
  }
  if (Buffer.byteLength(part) > 500) throw Error('Translation input too long')
  return [...parts, part]
}

export async function translateMarathi(text: string): Promise<string> {
  const url = new URL('https://api.mymemory.translated.net/get')
  url.searchParams.set('langpair', 'mr|hi')
  url.searchParams.set('q', text)
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), redirect: 'error' })
  if (!response.ok) throw Error('Translation HTTP ' + response.status)
  const result = await response.json()
  const translated = result?.responseData?.translatedText
  if (Number(result?.responseStatus) !== 200 || result.quotaFinished || typeof translated !== 'string'
    || !/[अ-ह]/.test(translated) || /[<>]|https?:|MYMEMORY|\bLIMIT EXCEEDED\b/i.test(translated)) {
    throw Error('No usable translation')
  }
  return translated.trim()
}

export async function hindiBrief(title: string, body: string, language: 'hi' | 'mr', translate = translateMarathi) {
  const sentences = selectSentences(title, body)
  if (!sentences.length) return
  if (language === 'hi') return sentences.join(' ')
  const output: string[] = []
  for (const sentence of sentences) {
    const parts: string[] = []
    for (const part of chunks(sentence)) parts.push(await translate(part))
    const text = parts.join(' ').trim()
    // Skip failed translations, and don't publish a changed date, count or amount.
    if (!text || text === sentence || numbers(text) !== numbers(sentence) || parties(text) !== parties(sentence)
      || /[<>]|https?:|लोकमत|महासंवाद|भास्कर हिंदी|(?:आहे|होते|आहेत|यांनी|आणि|त्यांनी)(?:[।., ]|$)/.test(text)) continue
    output.push(text.replace(/[.।]+$/, '') + '।')
  }
  return output.join(' ') || undefined
}
