import { useState } from 'react'
import type { Issue } from '../../shared/issue'
import { formatIssueDate, issuePath } from './issues'

export function Archive({ issues }: { issues: Issue[] }) {
  const [filter, setFilter] = useState('')
  const months = new Map<string, Issue[]>()
  for (const issue of issues) {
    const month = issue.date.slice(0, 7)
    const group = months.get(month) ?? []
    group.push(issue)
    months.set(month, group)
  }
  const groups = Array.from(months).filter(([month]) => !filter || filter === month)
  const count = groups.reduce((total, [, group]) => total + group.length, 0)
  const monthLabel = (month: string) => formatIssueDate(month + '-01', { month: 'long', year: 'numeric' })

  return <div className="archive">
    <div className="edition-heading">
      <div>
        <h1>Issue archive</h1>
        <p>{count} {count === 1 ? 'issue' : 'issues'} available</p>
      </div>
      {months.size > 0 && <label className="month-filter">
        <span>Filter by month</span>
        <select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="">All months</option>
          {Array.from(months.keys(), month => <option key={month} value={month}>{monthLabel(month)}</option>)}
        </select>
      </label>}
    </div>
    {count === 0 && <p className="public-message">Published issues will appear here.</p>}
    {groups.map(([month, group]) => <section className="archive-month" key={month}>
      <h2>{monthLabel(month)}</h2>
      <div className="archive-grid">
        {group.map(issue => <a className="issue-card" key={issue.date} href={issuePath(issue.date)}>
          <div className="cover-preview">
            <img loading="lazy" decoding="async" src={issue.thumbnails?.[0] || issue.pages[0]} alt="" />
          </div>
          <div className="issue-card-info">
            <div>
              <time dateTime={issue.date}>{formatIssueDate(issue.date)}</time>
              <p>{issue.pages.length} {issue.pages.length === 1 ? 'page' : 'pages'}{issue.sample && ' · Local preview'}</p>
            </div>
            <span aria-hidden="true">↗</span>
          </div>
        </a>)}
      </div>
    </section>)}
  </div>
}
