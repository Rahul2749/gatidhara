export class AdminError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/admin' + path, options)
  const data = await response.json()
  if (!response.ok) throw new AdminError(response.status, data.error || 'Request failed.')
  return data
}

export const post = { method: 'POST', headers: { 'X-Gatidhara-Admin': '1' } }
