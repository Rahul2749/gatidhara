import { useEffect, useState } from 'react'
import { articlePath, categories, type Article, type Draft, type Bulletin } from '../../shared/article'
import type { Revision } from '../../shared/admin'
import { post, request } from './adminRequest'
import { Story } from './News'

type Listing = { id: string; title: string; slug: string; published: number; changed: number }

function newDraft(): Draft {
  return {
    id: crypto.randomUUID(), version: 0, live: false,
    draft: {
      title: '', slug: '', summary: '', body: '', category: categories[0], author: 'गतिधारा संवाददाता',
      image: '', alt: '', caption: '', publishedAt: new Date().toISOString(), issue: '', page: 1
    }
  }
}

function slugify(title: string) {
  return title.normalize().toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^[^\p{L}\p{N}]+/u, '').slice(0, 100).replace(/-+$/, '')
}

function ist(instant: string) {
  return new Date(Date.parse(instant) + 330 * 60000).toISOString().slice(0, 16)
}

export function Articles({ close }: { close: () => void }) {
  const [list, setList] = useState<Listing[]>()
  const [record, setRecord] = useState<Draft>()
  const [issues, setIssues] = useState<Revision[]>([])
  const [stories, setStories] = useState<Bulletin[]>([])
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (record) return
    const controller = new AbortController()
    request<Listing[]>('/articles', { signal: controller.signal }).then(setList)
      .catch(problem => { if (!controller.signal.aborted) setError(problem.message) })
    return () => controller.abort()
  }, [record])

  useEffect(() => {
    if (!record?.id) return
    const controller = new AbortController()
    fetch('/api/daily-news', { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() : [])
      .then(items => { if (!controller.signal.aborted) setStories(items) })
      .catch(() => { if (!controller.signal.aborted) setStories([]) })
    return () => controller.abort()
  }, [record?.id])

  useEffect(() => {
    if (!dirty) return
    function warn(e: BeforeUnloadEvent) { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  async function run(operation: () => Promise<void>) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await operation()
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }

  function edit(id?: string) {
    void run(async () => {
      const revisions = await request<Revision[]>('/revisions')
      setIssues(revisions.filter(r => r.published))
      setRecord(id ? await request<Draft>('/articles/' + id) : newDraft())
      window.scrollTo(0, 0)
    })
  }

  if (!record) return <div className="desk">
    <div className="desk-row">
      <button disabled={busy} onClick={close}>← Issues</button>
      <h1>लेख</h1>
      <button disabled={busy} className="primary" onClick={() => edit()}>नया लेख</button>
    </div>
    {error && <p role="alert" className="desk-error">{error}</p>}
    {list?.length === 0 && <p>अभी कोई लेख नहीं है।</p>}
    {list?.map(item => <div key={item.id} className="desk-card desk-row">
      <div><b>{item.title}</b><p>{item.published ? 'प्रकाशित' : 'मसौदा'} {item.published && !!item.changed && '· बदलाव बाकी हैं'}</p></div>
      <div className="desk-actions">
        {!!item.published && <a href={articlePath(item.slug)} target="_blank" rel="noreferrer">लेख देखें ↗</a>}
        <button disabled={busy} onClick={() => edit(item.id)}>संपादित करें</button>
      </div>
    </div>)}
  </div>

  const { draft, live, version, id } = record
  const edition = issues.find(issue => issue.date === draft.issue)
  const printed = edition && {
    date: edition.date,
    pages: Array.from({ length: edition.pageCount }, (_, i) => '/media/' + edition.id + '/' + (i + 1) + '/thumb')
  }

  function change(fields: Partial<Article>) {
    setRecord(old => old && ({ ...old, draft: { ...old.draft, ...fields } }))
    setDirty(true)
    setMessage('')
  }

  function save(action: 'save' | 'publish' | 'unpublish') {
    if (action === 'unpublish' && !confirm('लेख को वेबसाइट से हटाकर मसौदे में रखें?')) return
    void run(async () => {
      const saved = await request<Draft>('/articles/' + id, {
        method: 'PUT', headers: { ...post.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft, version, action })
      })
      setRecord(saved)
      setDirty(false)
      setMessage({ save: 'मसौदा सहेजा गया', publish: 'लेख प्रकाशित हुआ', unpublish: 'लेख अब सार्वजनिक नहीं है। मसौदा सुरक्षित है।' }[action])
    })
  }

  function upload(file: File) {
    if (file.size > 8 * 1024 * 1024) return setError('Choose a photo up to 8 MB.')
    void run(async () => {
      const photo = await request<{ id: string }>('/photos', {
        ...post, headers: { ...post.headers, 'Content-Type': file.type }, body: file
      })
      change({ image: photo.id })
    })
  }

  return <div className="desk editor" lang="hi">
    <div className="desk-row">
      <button disabled={busy} onClick={() => {
        if (dirty && !confirm('बिना सहेजे वापस जाएँ?')) return
        setPreview(false)
        setDirty(false)
        setRecord(undefined)
        setList(undefined)
        setError('')
        setMessage('')
        window.scrollTo(0, 0)
      }}>← सभी लेख</button>
      <h2>{version ? 'लेख संपादित करें' : 'नया लेख'}</h2>
      <b>{live ? 'प्रकाशित' : 'मसौदा'}{dirty && ' · असहेजा'}</b>
    </div>
    {preview ? <Story item={draft} issue={printed} preview /> : <fieldset disabled={busy} className="edit-fields">
      <div>
        <div className="desk-card">
          <label>शीर्षक<textarea rows={2} maxLength={300} className="headline" value={draft.title}
            onChange={e => change({ title: e.target.value,
              slug: !version && draft.slug === slugify(draft.title) ? slugify(e.target.value) : draft.slug })} /></label>
          <label>वेब पता · /news/ <input value={draft.slug} readOnly={!!version} maxLength={120}
            onChange={e => change({ slug: e.target.value })} /></label>
          <small>पहली बार सहेजने के बाद वेब पता स्थायी होगा।</small>
          <label>सारांश<textarea rows={3} maxLength={500} value={draft.summary}
            onChange={e => change({ summary: e.target.value })} /></label>
          <label>लेख का पाठ<textarea rows={14} maxLength={100000} value={draft.body}
            onChange={e => change({ body: e.target.value })} /></label>
        </div>
        <div className="desk-card">
          <label>मुख्य तस्वीर · JPEG, PNG, WebP (8 MB)
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => {
              const file = e.target.files?.[0]
              if (file) upload(file)
              e.target.value = ''
            }} /></label>
          {draft.image && <>
            <img src={'/api/admin/photos/' + draft.image + '/480'} alt={draft.alt} />
            <button onClick={() => change({ image: '', caption: '', alt: '' })}>तस्वीर हटाएँ</button>
            <label>कैप्शन<input value={draft.caption} maxLength={500} onChange={e => change({ caption: e.target.value })} /></label>
            <label>वैकल्पिक पाठ<input value={draft.alt} maxLength={300} onChange={e => change({ alt: e.target.value })} /></label>
          </>}
        </div>
      </div>
      <div>
        <div className="desk-card">
          <h2>प्रकाशन</h2>
          <label>दैनिक खबर से जोड़ें · वैकल्पिक
            <select value={draft.dailyUrl ?? ''} onChange={e => change({ dailyUrl: e.target.value || undefined })}>
              <option value="">कोई खबर नहीं</option>
              {draft.dailyUrl && !stories.some(item => item.url === draft.dailyUrl) &&
                <option value={draft.dailyUrl}>पहले से जुड़ी खबर</option>}
              {stories.map(item => <option key={item.url} value={item.url}
                disabled={!!item.articleSlug && item.articleSlug !== draft.slug}>{item.title}</option>)}
            </select>
          </label>
          <label>श्रेणी<select value={draft.category} onChange={e => change({ category: e.target.value })}>
            {categories.map(name => <option key={name}>{name}</option>)}</select></label>
          <label>लेखक<input value={draft.author} maxLength={120} onChange={e => change({ author: e.target.value })} /></label>
          <label>तारीख और समय · IST<input type="datetime-local" value={ist(draft.publishedAt)}
            onChange={e => {
              const instant = Date.parse(e.target.value + '+05:30')
              if (Number.isFinite(instant)) change({ publishedAt: new Date(instant).toISOString() })
            }} /></label>
          {live && <button onClick={() => save('unpublish')}>अप्रकाशित करें</button>}
        </div>
        <div className="desk-card">
          <h2>ई-पेपर से जोड़ें</h2>
          <label>अंक · वैकल्पिक<select value={draft.issue} onChange={e => change({ issue: e.target.value, page: 1 })}>
            <option value="">कोई अंक नहीं</option>
            {draft.issue && !edition && <option value={draft.issue}>{draft.issue} · अनुपलब्ध</option>}
            {issues.map(item => <option key={item.id}>{item.date}</option>)}</select></label>
          {printed && <>
            <label>पृष्ठ<select value={draft.page} onChange={e => change({ page: Number(e.target.value) })}>
              {printed.pages.map((url, i) => <option key={url}>{i + 1}</option>)}</select></label>
            <img src={printed.pages[draft.page - 1]} alt={'पृष्ठ ' + draft.page} />
          </>}
          {draft.issue && !printed?.pages[draft.page - 1] && <p role="alert">अंक या पृष्ठ फिर से चुनें।</p>}
        </div>
      </div>
    </fieldset>}
    <div className="editor-bar">
      {error && <p className="desk-error" role="alert">{error}</p>}
      <div role="status">{busy ? 'कृपया प्रतीक्षा करें…' : message}
        {live && <a target="_blank" rel="noreferrer" href={articlePath(draft.slug)}> प्रकाशित लेख ↗</a>}</div>
      <div className="desk-actions">
        <button disabled={busy} onClick={() => save('save')}>सहेजें</button>
        <button disabled={busy} onClick={() => {
          setPreview(!preview)
          window.scrollTo(0, 0)
        }}>{preview ? 'संपादन' : 'पूर्वावलोकन'}</button>
        <button disabled={busy} className="primary" onClick={() => save('publish')}>
          {live ? 'अपडेट करें' : 'प्रकाशित करें'}</button>
      </div>
    </div>
  </div>
}
