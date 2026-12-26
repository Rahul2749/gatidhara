import { useEffect, useState } from 'react'
import { articlePath, type Article, type Feed, type Headline, type Bulletin } from '../../shared/article'
import type { Issue } from '../../shared/issue'
import { issuePath } from './issues'

const date = new Intl.DateTimeFormat('hi-IN-u-nu-deva', { dateStyle: 'long', timeZone: 'Asia/Kolkata' })
const time = new Intl.DateTimeFormat('hi-IN-u-nu-deva', { timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const topicPath = (name: string) => '/?category=' + encodeURIComponent(name)

function useNews<T>(url: string) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setData(undefined)
    setFailed(false)
    if (!url) return
    fetch(url, { signal: controller.signal }).then(response => {
      if (!response.ok) throw Error()
      return response.json()
    }).then(value => { if (!controller.signal.aborted) setData(value) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [url])
  return { data, failed }
}

function Topics({ topics, selected }: { topics: string[]; selected: string }) {
  return <nav className="topics" aria-label="विभाग">
    <a href="/" aria-current={!selected ? 'page' : undefined}>मुख्य पृष्ठ</a>
    {topics.map(topic => <a href={topicPath(topic)} key={topic}
      aria-current={topic === selected ? 'page' : undefined}>{topic}</a>)}
  </nav>
}

function Photo({ item, small, preview }: { item: Headline; small?: boolean; preview?: boolean }) {
  if (!item.image) return null
  const src = (preview ? '/api/admin/photos/' : '/photos/') + item.image + '/'
  return <img className="news-photo" alt={item.alt} src={src + (small ? 480 : 1440)}
    srcSet={small ? undefined : src + '480 480w, ' + src + '1440 1440w'}
    sizes={small ? undefined : '(max-width: 760px) 95vw, 800px'}
    loading={small ? 'lazy' : 'eager'} />
}

function Edition({ issue, page }: { issue: Issue; page?: number }) {
  const href = issuePath(issue.date, page)
  return <aside className="edition-box">
    <a href={href}><img src={issue.thumbnails?.[(page ?? 1) - 1] || issue.pages[(page ?? 1) - 1]}
      alt={page ? 'गतिधारा · पृष्ठ ' + page : 'गतिधारा का मुखपृष्ठ'} /></a>
    <div>
      <b>{page ? 'इस अंक में प्रकाशित' : 'नवीनतम ई-पेपर'}</b>
      <h2>{date.format(new Date(issue.date))}</h2>
      {issue.pages.length.toLocaleString('hi-IN-u-nu-deva')} पृष्ठ {issue.sample && '· Sample'}
      <div><a className="open-issue" href={href}>{page ? 'पृष्ठ ' + page + ' खोलें' : 'अंक पढ़ें'} ↗</a>
        <a className="older" href={page ? issuePath(issue.date) : '/archive'}>{page ? 'पूरा अंक' : 'पुराने अंक'} →</a></div>
    </div>
  </aside>
}

function StoryList({ items }: { items: Headline[] }) {
  return <>{items.map(item => <a className="story-row" key={item.slug} href={articlePath(item.slug)}>
    <div><small>{item.category}　 /　 {date.format(new Date(item.publishedAt))} · {time.format(new Date(item.publishedAt))}</small>
      <h3>{item.title}</h3></div>
    <Photo item={item} small />
  </a>)}</>
}

type DailyStory = Omit<Bulletin, 'source'>

function DailyNews({ stories }: { stories: DailyStory[] }) {
  return <section className="daily" aria-labelledby="daily-heading">
    <h2 id="daily-heading">महाराष्ट्र की खबरें संक्षेप में</h2>
    {stories.map(story => <article key={story.url}>
      <small>{story.area}　/　{story.topic === 'कानून' ? 'कानून और नीति' : story.topic}</small>
      <h3 lang={story.language}>{story.articleSlug
        ? <a href={articlePath(story.articleSlug)}>{story.title}</a> : story.title}</h3>
      {story.summary && <p lang="hi">{story.summary}</p>}
      <div><time dateTime={story.publishedAt}>
        {date.format(new Date(story.publishedAt))} · {time.format(new Date(story.publishedAt))}
      </time>
        {story.articleSlug
          ? <a className="full-story" href={articlePath(story.articleSlug)}>पूरी खबर पढ़ें →</a>
          : <a href={story.url} target="_blank" rel="noopener noreferrer">मूल खबर पढ़ें ↗</a>}
      </div>
    </article>)}
  </section>
}

export function Home({ issue, issueFailed }: { issue?: Issue; issueFailed: boolean }) {
  const params = new URLSearchParams(location.search)
  const category = params.get('category') || ''
  const offset = Math.max(0, Number(params.get('offset')) || 0)
  const { data, failed } = useNews<Feed>('/api/articles?' + new URLSearchParams({ category, offset: String(offset) }))
  const [lead, ...rest] = data?.articles ?? []
  const showDaily = !category && !offset
  const { data: daily } = useNews<DailyStory[]>(showDaily ? '/api/daily-news' : '')
  const digestItems = daily?.filter(story => !lead || story.articleSlug !== lead.slug)
  const digest = digestItems?.length ? <DailyNews stories={digestItems} /> : null
  const latest = rest.filter(item => !daily?.some(story => story.articleSlug === item.slug))
  const link = (start: number) => '/?' + new URLSearchParams({ category, offset: String(start) })
  return <div className="news" lang="hi">
    {(data?.categories.length || category) ? <Topics topics={data?.categories ?? []} selected={category} /> : null}
    {category && <h2>{category}</h2>}
    {issueFailed && <p role="alert">ई-पेपर लोड नहीं हो सका। <a href="/archive">पुराने अंक देखें</a></p>}
    <div className={'columns front' + ((!lead && !digest) || !issue ? ' single' : '')}>
      {issue && <Edition issue={issue} />}
      {!lead && digest}
      {lead && <a className="lead" href={articlePath(lead.slug)}>
        <Photo item={lead} />
        <small>{lead.category}　 /　 {date.format(new Date(lead.publishedAt))} · {time.format(new Date(lead.publishedAt))}</small>
        <h1>{lead.title}</h1>
        {lead.summary && <p>{lead.summary}</p>}
      </a>}
    </div>
    {failed && <p role="alert">खबरें लोड नहीं हो सकीं। <a href="/">फिर प्रयास करें</a></p>}
    {lead && digest}
    {data && !lead && !digest && (!issue || category || offset > 0) && <p>अभी कोई खबर उपलब्ध नहीं है।</p>}
    {latest.length > 0 && <section className="more-news"><h2>ताज़ा खबरें</h2><StoryList items={latest} /></section>}
    <div className="news-paging">
      {offset > 0 && <a href={link(Math.max(0, offset - 15))}>← नई खबरें</a>}
      {data?.more && <a href={link(offset + 15)}>पुरानी खबरें →</a>}
    </div>
  </div>
}

export function Story({ item, issue, related, preview = false }: { item: Article; issue?: Issue; related?: Headline[]; preview?: boolean }) {
  const [size, setSize] = useState(19)
  const printed = issue && issue.date === item.issue && issue.pages[item.page - 1] ? issue : undefined
  return <article className="news" lang="hi">
    <small><a href="/">मुख्य पृष्ठ</a>　 /　 <a href={topicPath(item.category)}>{item.category}</a></small>
    <h1>{item.title}</h1>
    {item.summary && <p className="standfirst">{item.summary}</p>}
    <div className="byline"><div><b>{item.author}</b><br />
      <time dateTime={item.publishedAt}>{date.format(new Date(item.publishedAt))} · {time.format(new Date(item.publishedAt))}</time></div>
      <div><button type="button" title="अक्षर छोटे करें" disabled={size <= 16} onClick={() => setSize(size - 1)}>अ−</button>
        <button type="button" title="अक्षर बड़े करें" disabled={size >= 28} onClick={() => setSize(size + 1)}>अ+</button></div>
    </div>
    <div className="columns">
      <div>
        {printed && <a className="print-link" href={issuePath(printed.date, item.page)}>ई-पेपर में पढ़ें　 ·　 पृष्ठ {item.page} ↗</a>}
        {item.image && <figure><Photo item={item} preview={preview} /><figcaption>{item.caption}</figcaption></figure>}
        <div className="article-copy" style={{ fontSize: size }}>{item.body}</div>
        {item.dailyUrl && <p><a className="original-story" href={item.dailyUrl}
          target="_blank" rel="noopener noreferrer">मूल खबर पढ़ें ↗</a></p>}
        <a href={topicPath(item.category)}>← {item.category} की और खबरें</a>
      </div>
      <div>
        {printed && <Edition issue={printed} page={item.page} />}
        {!preview && <Related item={item} articles={related} />}
      </div>
    </div>
  </article>
}

function Related({ item, articles }: { item: Article; articles?: Headline[] }) {
  const items = articles?.filter(a => a.slug !== item.slug).slice(0, 4)
  return items?.length ? <section className="more-news"><h2>और पढ़ें</h2><StoryList items={items} /></section> : null
}

export function ArticlePage({ slug, issues }: { slug: string; issues: Issue[] }) {
  const { data: topics } = useNews<Feed>('/api/articles')
  const { data, failed } = useNews<Article>('/api/articles/' + slug)
  useEffect(() => {
    if (data) document.title = data.title + ' | गतिधारा'
  }, [data])
  if (failed) return <p>लेख उपलब्ध नहीं है। <a href="/">मुख्य पृष्ठ</a></p>
  if (!data) return <p>लेख लोड हो रहा है…</p>
  return <div lang="hi">
    <Topics topics={topics?.categories ?? [data.category]} selected={data.category} />
    <Story item={data} related={topics?.articles} issue={issues.find(issue => issue.date === data.issue)} />
  </div>
}

export function PageStories({ date, page }: { date: string; page: number }) {
  const { data } = useNews<Feed>('/api/articles?issue=' + date + '&page=' + page)
  if (!data?.articles.length) return null
  return <div className="page-stories" lang="hi">इस पृष्ठ पर　
    {data.articles.map(item => <a href={articlePath(item.slug)} key={item.slug}>{item.title} ↗</a>)}
  </div>
}
