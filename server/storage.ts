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
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env
  if (!R2_ACCOUNT_ID && !R2_ACCESS_KEY_ID && !R2_SECRET_ACCESS_KEY && !R2_BUCKET) {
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
  const client = new S3Client({
    region: 'auto',
    endpoint: 'https://' + R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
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
          Bucket: R2_BUCKET, Key: key, Body: body, ContentType: contentType, ContentLength: length
        }))
      } finally {
        body.destroy()
      }
    },
    async get(key, signal) {
      const object = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }), { abortSignal: signal })
      if (!object.Body) throw new Error('Storage returned an empty response.')
      return { body: object.Body as Readable, length: object.ContentLength }
    }
  }
}
