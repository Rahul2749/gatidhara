import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Readable } from 'node:stream'
import { pageKey } from '../server/processing.ts'
import { openStorage } from '../server/storage.ts'

if (!process.env.R2_BUCKET && !process.env.TIGRIS_BUCKET) {
  throw new Error('Configure the destination R2 or Tigris bucket before migrating local media.')
}

const data = resolve(process.env.DATA_DIR || 'data')
const media = join(data, 'media')
const destination = openStorage(media)
const files = new Map<string, string>()

try {
  for (const entry of await readdir(media, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    files.set(relative(media, path).split(sep).join('/'), path)
  }
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
}

const db = new DatabaseSync(join(data, 'gatidhara.sqlite'), { readOnly: true })
try {
  // A ready revision must have its original PDF and every page and thumbnail.
  for (const revision of db.prepare("SELECT id, page_count FROM revisions WHERE status = 'ready'").all()) {
    const id = String(revision.id)
    const keys = [id + '/source.pdf']
    for (let page = 1; page <= Number(revision.page_count); page++) {
      keys.push(pageKey(id, page, 'page'), pageKey(id, page, 'thumb'))
    }
    for (const key of keys) {
      if (!files.has(key)) throw new Error('Missing local media: ' + key)
    }
  }
} finally {
  db.close()
}

async function digest(body: Readable) {
  const hash = createHash('sha256')
  for await (const chunk of body) hash.update(chunk)
  return hash.digest('hex')
}

for (const [key, path] of files) {
  const contentType = key.endsWith('.pdf') ? 'application/pdf'
    : key.endsWith('.webp') ? 'image/webp'
    : key.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream'
  const expected = await digest(createReadStream(path))
  await destination.put(key, path, contentType)
  const { body } = await destination.get(key, AbortSignal.timeout(120_000))
  if (await digest(body) !== expected) throw new Error('Remote media verification failed: ' + key)
  console.log('Copied and verified ' + key)
}

console.log(`Migration complete. ${files.size} objects copied and verified.`)
