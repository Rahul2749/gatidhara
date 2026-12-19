import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import type { Issue } from '../../shared/issue'
import { formatIssueDate, issuePath } from './issues'

const MAX_ZOOM = 3

type PageListProps = {
  issue: Issue
  page: number
  selectPage: (event: MouseEvent<HTMLAnchorElement>, page: number) => void
}

function PageList({ issue, page, selectPage }: PageListProps) {
  return <div className="page-grid">
    {issue.pages.map((url, index) => {
      const number = index + 1
      return <a className="page-tile" key={url} href={issuePath(issue.date, number)}
        onClick={event => selectPage(event, number)} aria-current={page === number ? 'page' : undefined}>
        {issue.thumbnails?.[index] && <img src={issue.thumbnails[index]} alt="" loading="lazy" decoding="async" />}
        <span>Page {number}</span>
      </a>
    })}
  </div>
}

export function Reader({ issue, page, latest, openPage }: {
  issue: Issue; page: number; latest: boolean; openPage: (href: string) => void
}) {
  const [zoom, setZoom] = useState(1)
  const [failedPage, setFailedPage] = useState<number>()
  const [attempt, setAttempt] = useState(0)
  const [feedback, setFeedback] = useState('')
  const [showShareLink, setShowShareLink] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const reader = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLDialogElement>(null)
  const paper = useRef<HTMLImageElement>(null)
  const zoomRef = useRef(1)
  const anchor = useRef<{ x: number; y: number; fractionX: number; fractionY: number }>(null)
  const pageCount = issue.pages.length
  const image = issue.pages[page - 1]
  const shareUrl = new URL(issuePath(issue.date, page), location.origin).href
  const pageList = { issue, page, selectPage }

  useLayoutEffect(() => {
    zoomRef.current = 1
    anchor.current = null
    setZoom(1)
    setFailedPage(undefined)
    setFeedback('')
    setShowShareLink(false)
    viewport.current?.scrollTo(0, 0)
  }, [page])

  useLayoutEffect(() => {
    const point = anchor.current
    const frame = viewport.current
    if (!point || !frame || !paper.current) return
    const rect = paper.current.getBoundingClientRect()
    frame.scrollLeft += rect.left + rect.width * point.fractionX - point.x
    frame.scrollTop += rect.top + rect.height * point.fractionY - point.y
    anchor.current = null
  }, [zoom])

  function changeZoom(level: number, point?: { x: number; y: number }) {
    const next = Math.min(MAX_ZOOM, Math.max(1, level))
    if (next === zoomRef.current) return
    const rect = paper.current?.getBoundingClientRect()
    if (rect && point && rect.width && rect.height) {
      anchor.current = {
        ...point, fractionX: (point.x - rect.left) / rect.width, fractionY: (point.y - rect.top) / rect.height
      }
    }
    zoomRef.current = next
    setZoom(next)
  }

  useEffect(() => {
    const frame = viewport.current
    if (!frame) return
    let pinch: { distance: number; startZoom: number } | undefined
    function measure(touches: TouchList) {
      const [a, b] = [touches[0], touches[1]]
      return { distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
    }
    function begin(event: TouchEvent) {
      if (event.touches.length !== 2) return
      const { distance } = measure(event.touches)
      pinch = distance > 0 ? { distance, startZoom: zoomRef.current } : undefined
    }
    function move(event: TouchEvent) {
      if (!pinch || event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const point = measure(event.touches)
      changeZoom(pinch.startZoom * point.distance / pinch.distance, point)
    }
    function end() { pinch = undefined }
    frame.addEventListener('touchstart', begin, { passive: true })
    frame.addEventListener('touchmove', move, { passive: false })
    frame.addEventListener('touchend', end)
    frame.addEventListener('touchcancel', end)
    return () => {
      frame.removeEventListener('touchstart', begin)
      frame.removeEventListener('touchmove', move)
      frame.removeEventListener('touchend', end)
      frame.removeEventListener('touchcancel', end)
    }
  }, [Boolean(image), failedPage])

  useEffect(() => {
    const update = () => setExpanded(document.fullscreenElement === reader.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  function selectPage(event: MouseEvent<HTMLAnchorElement>, next: number) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    picker.current?.close()
    openPage(issuePath(issue.date, next))
  }

  async function sharePage() {
    try {
      await navigator.clipboard.writeText(shareUrl)
      setFeedback('Page link copied.')
      setShowShareLink(false)
    } catch {
      setFeedback('')
      setShowShareLink(true)
    }
  }

  async function toggleFullscreen() {
    try {
      if (expanded) await document.exitFullscreen()
      else await reader.current?.requestFullscreen()
    } catch {
      setFeedback('Full screen is unavailable in this browser.')
    }
  }

  function openPicker() {
    picker.current?.showModal()
    setPickerOpen(true)
  }

  return <>
    <div className="edition-heading">
      <div>
        <h1>{latest ? 'Latest issue' : 'Newspaper reader'}</h1>
        <p><time dateTime={issue.date}>{formatIssueDate(issue.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</time>
          {issue.sample && <span className="sample-label">Local preview</span>}</p>
      </div>
      {image && <div className="edition-actions">
        <button className="share-button" type="button" onClick={() => void sharePage()}>
          <span aria-hidden="true">↗</span> Copy page link
        </button>
        {feedback && <p className="reader-feedback" role="status">{feedback}</p>}
        {showShareLink && <input className="share-url" aria-label="Page link" value={shareUrl} readOnly
          autoFocus onFocus={event => event.currentTarget.select()} />}
      </div>}
    </div>
    {!image ? <div className="public-message">
      <h2>Page unavailable</h2><a href={issuePath(issue.date)}>Open the front page</a>
    </div> : <div className="reader-layout">
      <aside className="reader-sidebar" aria-label="Page thumbnails">
        <div className="sidebar-heading"><h2>Pages</h2><span>{pageCount}</span></div>
        <PageList {...pageList} />
      </aside>
      <div className="reader-panel" ref={reader} onKeyDown={event => {
        if (zoom !== 1 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.target !== viewport.current && event.target !== reader.current) return
        const next = event.key === 'ArrowLeft' ? page - 1 : event.key === 'ArrowRight' ? page + 1 : page
        if (next !== page && next >= 1 && next <= pageCount) {
          event.preventDefault()
          openPage(issuePath(issue.date, next))
        }
      }}>
        <div className="reader-tools" aria-label="Reading controls">
          <div className="tool-group page-controls">
            {page > 1 ? <a className="tool-button" href={issuePath(issue.date, page - 1)}
              aria-label="Previous page" onClick={event => selectPage(event, page - 1)}>‹</a>
              : <button className="tool-button" type="button" disabled aria-label="Previous page">‹</button>}
            <span className="page-counter" role="status">Page <strong>{page}</strong> of {pageCount}</span>
            {page < pageCount ? <a className="tool-button" href={issuePath(issue.date, page + 1)}
              aria-label="Next page" onClick={event => selectPage(event, page + 1)}>›</a>
              : <button className="tool-button" type="button" disabled aria-label="Next page">›</button>}
          </div>
          <div className="tool-group zoom-controls">
            <button className="tool-button" type="button" aria-label="Zoom out" disabled={zoom <= 1}
              onClick={() => changeZoom(zoom - 0.25)}>−</button>
            <button className="tool-button zoom-level" type="button" aria-label="Reset zoom"
              onClick={() => { changeZoom(1); viewport.current?.scrollTo(0, 0) }}>{Math.round(zoom * 100)}%</button>
            <button className="tool-button" type="button" aria-label="Zoom in" disabled={zoom >= MAX_ZOOM}
              onClick={() => changeZoom(zoom + 0.25)}>+</button>
          </div>
          <button className="tool-button open-pages" type="button" aria-haspopup="dialog"
            onClick={openPicker}>Pages</button>
          {document.fullscreenEnabled && <button className="tool-button fullscreen-button" type="button"
            onClick={() => void toggleFullscreen()}>{expanded ? 'Exit full screen' : 'Full screen'}</button>}
        </div>
        <div className="reader-viewport" ref={viewport} tabIndex={0} aria-label={'Newspaper page ' + page}>
          {failedPage === page ? <div className="public-message page-error">
            <p>This page couldn’t load.</p>
            <button type="button" className="share-button" onClick={() => { setFailedPage(undefined); setAttempt(value => value + 1) }}>
              Try again
            </button>
          </div> : <img className="paper" key={page + ':' + attempt} ref={paper} src={image} fetchPriority="high"
            alt={'Gatidhara newspaper, page ' + page + ' of ' + pageCount} draggable={false}
            onError={() => setFailedPage(page)} style={{ width: 'min(' + zoom * 760 + 'px, ' + zoom * 100 + '%)' }} />}
        </div>
        <dialog className="page-dialog" ref={picker} aria-labelledby="picker-heading" onClose={() => setPickerOpen(false)}
          onClick={event => { if (event.target === event.currentTarget) picker.current?.close() }}>
          <div className="page-dialog-content">
            <div className="sidebar-heading">
              <h2 id="picker-heading">Choose a page</h2>
              <button className="tool-button" type="button" onClick={() => picker.current?.close()}>Close</button>
            </div>
            {pickerOpen && <PageList {...pageList} />}
          </div>
        </dialog>
      </div>
    </div>}
  </>
}
