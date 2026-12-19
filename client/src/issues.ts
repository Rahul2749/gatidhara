export function formatIssueDate(date: string, options: Intl.DateTimeFormatOptions = { dateStyle: 'long' }) {
  return new Intl.DateTimeFormat('en-IN', { ...options, timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'))
}

export function issuePath(date: string, page = 1) {
  return '/read/' + date + '/' + page
}
