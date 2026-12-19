import { useEffect, useState, type FormEvent } from 'react'
import { MAX_PDF_BYTES, type Revision } from '../../shared/admin'

type Session = { configured: boolean; signedIn: boolean }

class AdminError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/admin' + path, options)
  const data = await response.json()
  if (!response.ok) throw new AdminError(response.status, data.error || 'Request failed.')
  return data
}

const post = { method: 'POST', headers: { 'X-Gatidhara-Admin': '1' } }

function upload(date: string, file: File, progress: (percent: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', '/api/admin/uploads/' + encodeURIComponent(date))
    xhr.setRequestHeader('Content-Type', 'application/pdf')
    xhr.setRequestHeader('X-Gatidhara-Admin', '1')
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) progress(Math.floor(event.loaded / event.total * 100))
    }
    xhr.onload = () => {
      if (xhr.status === 202) resolve()
      else {
        let message = 'The upload could not be saved.'
        try { message = JSON.parse(xhr.responseText).error || message } catch { /* Network or proxy response. */ }
        reject(new AdminError(xhr.status, message))
      }
    }
    xhr.onerror = () => reject(new Error('Upload interrupted. Check your connection and try again.'))
    xhr.send(file)
  })
}

function displayDate(date: string) {
  return new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { dateStyle: 'long' })
}

const statusLabels: Record<Revision['status'], string> = {
  queued: 'Queued',
  processing: 'Processing',
  ready: 'Ready to publish',
  failed: 'Processing failed'
}

function IssuePreview({ revision, close }: { revision: Revision; close: () => void }) {
  const [page, setPage] = useState(1)
  const base = '/api/admin/media/' + revision.id + '/'
  return <div className="desk-card">
    <div className="desk-row">
      <h2>Preview · {displayDate(revision.date)}</h2>
      <button type="button" onClick={close}>Close preview</button>
    </div>
    <div className="preview-pages" aria-label="Preview pages">
      {Array.from({ length: revision.pageCount }, (_, i) => <button type="button" key={i}
        aria-pressed={page === i + 1} onClick={() => setPage(i + 1)}>
        <img loading="lazy" src={base + (i + 1) + '/thumb'} alt="" />
        Page {i + 1}
      </button>)}
    </div>
    <a className="page-preview" href={base + page + '/page'} target="_blank" rel="noreferrer"
      aria-label={'Open page ' + page + ' in a new tab'}>
      <img src={base + page + '/page'} alt={'Gatidhara page ' + page} />
    </a>
  </div>
}

export function Admin() {
  const [session, setSession] = useState<Session>()
  const [revisions, setRevisions] = useState<Revision[]>()
  const [preview, setPreview] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const [listError, setListError] = useState('')
  const [notice, setNotice] = useState('')
  const [refresh, setRefresh] = useState(0)

  const signedIn = session?.signedIn
  useEffect(() => {
    let active = true
    request<Session>('/session').then(data => { if (active) setSession(data) })
      .catch(() => { if (active) setError('Unable to open the publishing desk. Reload and try again.') })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!signedIn) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      try {
        const result = await request<Revision[]>('/revisions', { signal: controller.signal })
        if (!controller.signal.aborted) {
          setRevisions(result)
          setListError('')
        }
      } catch (problem) {
        if (controller.signal.aborted) return
        if (problem instanceof AdminError && problem.status === 401) {
          setSession({ configured: true, signedIn: false })
          setError('Your session expired. Sign in to continue.')
          return
        }
        setListError('Unable to refresh the issue list. Retrying…')
      }
      if (!controller.signal.aborted) timer = setTimeout(load, 2500)
    }
    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [signedIn, refresh])

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (problem) {
      if (signedIn && problem instanceof AdminError && problem.status === 401) {
        setSession({ configured: true, signedIn: false })
      }
      setError(problem instanceof Error ? problem.message : 'Try again.')
    } finally {
      setBusy(false)
      setProgress(undefined)
    }
  }

  function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void perform(async () => {
      await request('/login', {
        ...post, headers: { ...post.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: data.get('password') })
      })
      setRevisions(undefined)
      setPreview(undefined)
      setSession({ configured: true, signedIn: true })
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const file = data.get('pdf')
    if (!(file instanceof File) || !file.size || file.size > MAX_PDF_BYTES) {
      setError('Choose a PDF up to 64 MB.')
      return
    }
    void perform(async () => {
      setProgress(0)
      await upload(String(data.get('date')), file, setProgress)
      form.reset()
      setNotice('PDF received. The generated pages will appear below.')
      setRefresh(value => value + 1)
    })
  }

  function change(revision: Revision, action: 'publish' | 'unpublish' | 'retry') {
    void perform(async () => {
      await request('/revisions/' + revision.id + '/' + action, post)
      const feedback = { publish: 'Issue published.', unpublish: 'Issue removed from the reader.', retry: 'Processing retry queued.' }
      setNotice(feedback[action])
      setRefresh(value => value + 1)
    })
  }

  const selected = revisions?.find(item => item.id === preview && item.status === 'ready')
  return <div className="desk">
    <div className="desk-row">
      <h1>Publishing desk</h1>
      {signedIn && <button type="button" disabled={busy} onClick={() => void perform(async () => {
        await request('/logout', post)
        setSession({ configured: true, signedIn: false })
      })}>Sign out</button>}
    </div>
    {error && <p className="desk-error" role="alert">{error}</p>}
    {notice && <p className="desk-notice" role="status">{notice}</p>}

    {!session && !error && <p>Checking your session…</p>}
    {session && !session.configured && <p className="desk-card">Set <code>ADMIN_PASSWORD</code> in the server environment to enable publishing.</p>}
    {session?.configured && !signedIn && <form className="desk-card desk-form" onSubmit={signIn}>
      <label>Admin password <input name="password" type="password" autoComplete="current-password" required /></label>
      <button className="primary" disabled={busy}>Sign in</button>
    </form>}
    {signedIn && <>
      <form className="desk-card desk-form" onSubmit={submit}>
        <h2>Upload an issue</h2>
        <label>Publication date <input name="date" type="date" required /></label>
        <label>Newspaper PDF <input name="pdf" type="file" accept="application/pdf,.pdf" required /></label>
        <p className="desk-muted">Up to 64 MB and 40 pages. Upload again for the same date to prepare a correction.</p>
        <button className="primary" disabled={busy}>Upload PDF</button>
        {progress !== undefined && <label>{progress === 100 ? 'Saving upload…' : 'Uploading · ' + progress + '%'}
          <progress max="100" value={progress} /></label>}
      </form>
      <h2>Issues</h2>
      {listError && <p className="desk-error" role="status">{listError}</p>}
      {!revisions && !listError && <p>Loading issues…</p>}
      {revisions?.length === 0 && <p>Uploaded issues will appear here.</p>}
      {revisions?.map(revision => <article key={revision.id} className="desk-card desk-row issue-row">
        <div>
          <strong>{displayDate(revision.date)}</strong>
          <p>{revision.published ? 'Published' : statusLabels[revision.status]}
            {revision.status === 'ready' && ' · ' + revision.pageCount + ' pages'}</p>
          {revision.status === 'processing' && revision.pageCount > 0 &&
            <p>{revision.pagesDone} of {revision.pageCount} pages generated</p>}
          {revision.error && <p className="desk-error">{revision.error}</p>}
        </div>
        <div className="desk-actions">
          {revision.status === 'ready' && <button type="button" disabled={busy}
            onClick={() => setPreview(revision.id)}>Preview</button>}
          {revision.published && <button type="button" disabled={busy}
            onClick={() => change(revision, 'unpublish')}>Unpublish</button>}
          {revision.status === 'failed' && <button type="button" disabled={busy}
            onClick={() => change(revision, 'retry')}>Retry</button>}
        </div>
        {selected?.id === revision.id && <div className="issue-review">
          <IssuePreview key={selected.id} revision={selected} close={() => setPreview(undefined)} />
          {!revision.published && <button type="button" className="primary"
            disabled={busy} onClick={() => change(revision, 'publish')}>Publish this version</button>}
        </div>}
      </article>)}
    </>}
  </div>
}
