import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { Issue } from '../../shared/issue'
import { Reader } from './Reader'
import { Archive } from './Archive'
import './style.css'
import { issuePath } from './issues'
import { Home, ArticlePage, PageStories } from './News'
import './news.css'

const Admin = lazy(() => import('./Admin').then(module => ({ default: module.Admin })))

function App() {
  const [issues, setIssues] = useState<Issue[]>()
  const [failed, setFailed] = useState(false)
  const [path, setPath] = useState(() => location.pathname.replace(/\/+$/, '') || '/')
  const isAdmin = path === '/admin'
  const isArchive = path === '/archive'
  useEffect(() => {
    const sync = () => setPath(location.pathname.replace(/\/+$/, '') || '/')
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])
  useEffect(() => {
    if (isAdmin) return
    const controller = new AbortController()
    fetch('/api/issues', { signal: controller.signal }).then(response => {
      if (!response.ok) throw Error()
      return response.json()
    }).then(setIssues).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [isAdmin])
  const [, section, date, page] = path.split('/')
  const current = section === 'read' ? issues?.find(i => i.date === date) : issues?.[0]
  const isLatest = Boolean(current && current.date === issues?.[0]?.date)
  const title = isAdmin ? 'Publishing desk' : isArchive ? 'Issue archive'
    : current && section === 'read' ? current.date + ' · Page ' + page : 'समाचार और ई-पेपर'
  useEffect(() => {
    document.title = title + ' | Gatidhara'
  }, [title])

  function openPage(href: string) {
    if (href === path) return
    history.pushState(null, '', href)
    setPath(href)
  }

  const news = path === '/' || section === 'news'
  return <>
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="masthead">
      <div className="masthead-inner">
        <a className="brand" href="/" aria-label="Gatidhara home">
          <span className="brand-name" lang="hi">गतिधारा</span>
          <span className="brand-edition" lang="hi">साप्ताहिक</span>
        </a>
        <nav aria-label="Main navigation">
          {!news && <a href="/">Home</a>}
          <a href={issues?.[0] ? issuePath(issues[0].date) : '/archive'}
            aria-current={section === 'read' && isLatest ? 'page' : undefined}>{news ? 'ई-पेपर' : 'Latest issue'}</a>
          <a href="/archive" aria-current={isArchive ? 'page' : undefined}>{news ? 'पुराने अंक' : 'Archive'}</a>
        </nav>
      </div>
    </header>
    <main id="main" className="site-main">
      {isAdmin ? <Suspense fallback={<p role="status">Opening publishing desk…</p>}><Admin /></Suspense>
        : path === '/' ? <Home issue={issues?.[0]} issueFailed={failed} />
        : section === 'news' ? <ArticlePage slug={date} issues={issues ?? []} />
        : failed ? <div className="public-message"><h1>Unable to load the newspaper</h1><a href={path}>Try again</a></div>
        : !issues ? <p className="public-message" role="status">Loading newspaper…</p>
        : isArchive ? <Archive issues={issues} />
        : current ? <>
          <PageStories key={path} date={current.date} page={Number(page)} />
          <Reader key={current.date} issue={current} page={Number(page)} latest={isLatest} openPage={openPage} />
        </>
        : <div className="public-message">
          <h1>{issues.length ? 'Issue unavailable' : 'No issues published yet'}</h1>
          <a href="/archive">Browse the archive</a>
        </div>}
    </main>
    {!isAdmin && <footer className="site-footer"><span lang="hi">गतिधारा</span><span>Gatidhara e-paper</span></footer>}
  </>
}
createRoot(document.getElementById('root')!).render(<App />)
