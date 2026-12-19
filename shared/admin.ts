export const MAX_PDF_BYTES = 64 * 1024 * 1024

export type Revision = {
  id: string
  date: string
  status: 'queued' | 'processing' | 'ready' | 'failed'
  pageCount: number
  pagesDone: number
  error: string | null
  published: boolean
}
