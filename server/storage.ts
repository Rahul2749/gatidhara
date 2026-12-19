import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Readable } from 'node:stream'

export interface Storage {
  put(key: string, source: string, contentType: string): Promise<void>
  get(key: string, signal: AbortSignal): Promise<{ body: Readable; length?: number }>
}

export function openStorage(directory: string): Storage {
  const {
    R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET,
    TIGRIS_ACCESS_KEY_ID, TIGRIS_SECRET_ACCESS_KEY, TIGRIS_BUCKET
  } = process.env
  const r2Configured = R2_ACCOUNT_ID || R2_ACCESS_KEY_ID || R2_SECRET_ACCESS_KEY || R2_BUCKET
  const tigrisConfigured = TIGRIS_ACCESS_KEY_ID || TIGRIS_SECRET_ACCESS_KEY || TIGRIS_BUCKET

  if (tigrisConfigured) {
    if (r2Configured) throw new Error('Configure either Cloudflare R2 or Tigris for storage.')
    if (!TIGRIS_ACCESS_KEY_ID || !TIGRIS_SECRET_ACCESS_KEY || !TIGRIS_BUCKET) {
      throw new Error('Set all three Tigris settings or leave them all empty.')
    }
    return openS3Storage('https://t3.storage.dev', TIGRIS_ACCESS_KEY_ID, TIGRIS_SECRET_ACCESS_KEY, TIGRIS_BUCKET)
  }

  if (!r2Configured) {
    return {
      async put(key, source) {
        const target = join(directory, key)
        await mkdir(dirname(target), { recursive: true })
        await copyFile(source, target)
      },
      async get(key) {
        const path = join(directory, key)
        const { size } = await stat(path)
        return { body: createReadStream(path), length: size }
      }
    }
  }

  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) {
    throw new Error('Set all four R2 settings or leave them all empty for local storage.')
  }
  return openS3Storage('https://' + R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
    R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)
}

function openS3Storage(endpoint: string, accessKeyId: string, secretAccessKey: string, bucket: string): Storage {
  const client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: { accessKeyId, secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: { requestTimeout: 120_000 }
  })
  return {
    async put(key, source, contentType) {
      const length = (await stat(source)).size
      const body = createReadStream(source)
      try {
        await client.send(new PutObjectCommand({
          Bucket: bucket, Key: key, Body: body, ContentType: contentType, ContentLength: length
        }))
      } finally {
        body.destroy()
      }
    },
    async get(key, signal) {
      const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: signal })
      if (!object.Body) throw new Error('Storage returned an empty response.')
      return { body: object.Body as Readable, length: object.ContentLength }
    }
  }
}
