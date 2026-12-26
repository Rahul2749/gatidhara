export const categories = ['महाराष्ट्र', 'देश', 'दुनिया', 'शिक्षा', 'कानून', 'खेल', 'विज्ञान', 'पर्यटन', 'व्यापार', 'राजनीति', 'मनोरंजन', 'संपादकीय']
export type Article = {
  dailyUrl?: string
  title: string
  summary: string
  slug: string
  body: string
  category: string
  author: string
  publishedAt: string
  image: string
  alt: string
  caption: string
  issue: string
  page: number
}
export type Draft = {
  id: string
  draft: Article
  live: boolean
  version: number
}
export type Headline = Omit<Article, 'body'>
export type Bulletin = {
  articleSlug?: string
  title: string
  summary?: string
  url: string
  source: string
  language: 'hi' | 'mr'
  area: 'तुमसर' | 'भंडारा' | 'महाराष्ट्र'
  topic: 'शिक्षा' | 'कानून' | 'राजनीति'
  publishedAt: string
}
export type Feed = {
  articles: Headline[]
  categories: string[]
  more: boolean
}
export function articlePath(slug: string) {
  return '/news/' + encodeURIComponent(slug)
}
