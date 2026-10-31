import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { PassThrough, Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DeleteObjectCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { config } from '../config.js'

/** Photos & videos go to "media"; bills, LOA copies and other documents to "documents". */
export type Bucket = 'media' | 'documents'
export const bucketFor = (kind: 'PHOTO' | 'VIDEO' | 'DOCUMENT'): Bucket => (kind === 'DOCUMENT' ? 'documents' : 'media')

/**
 * Object storage behind a small interface. Development writes to local disk;
 * on AWS the same calls go to two S3 buckets.
 */
export interface Storage {
  put(bucket: Bucket, key: string, body: Readable, maxBytes: number, mime: string): Promise<{ bytes: number; sha256: string }>
  get(bucket: Bucket, key: string): Promise<{ stream: Readable; bytes: number }>
  remove(bucket: Bucket, key: string): Promise<void>
  /** Short-lived direct download URL, if the driver supports it (S3). */
  signedUrl?(bucket: Bucket, key: string, filename: string, mime: string): Promise<string>
}

export class FileTooLargeError extends Error {}

/** Counts bytes, hashes and enforces the size limit while data streams through. */
function meter(maxBytes: number) {
  const hash = createHash('sha256')
  let bytes = 0
  const t = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length
      if (bytes > maxBytes) return cb(new FileTooLargeError())
      hash.update(chunk)
      cb(null, chunk)
    },
  })
  return { t, result: () => ({ bytes, sha256: hash.digest('hex') }) }
}

class LocalDiskStorage implements Storage {
  constructor(private root: string) {}

  private path(bucket: Bucket, key: string) {
    const base = resolve(this.root, bucket)
    const p = resolve(base, key)
    if (!p.startsWith(base)) throw new Error('Invalid storage key')
    return p
  }

  async put(bucket: Bucket, key: string, body: Readable, maxBytes: number) {
    const path = this.path(bucket, key)
    await mkdir(dirname(path), { recursive: true })
    const m = meter(maxBytes)
    try {
      await pipeline(body, m.t, createWriteStream(path))
    } catch (e) {
      await rm(path, { force: true })
      throw e
    }
    return m.result()
  }

  async get(bucket: Bucket, key: string) {
    const path = this.path(bucket, key)
    const s = await stat(path)
    return { stream: createReadStream(path), bytes: s.size }
  }

  async remove(bucket: Bucket, key: string) {
    await rm(this.path(bucket, key), { force: true })
  }
}

class S3Storage implements Storage {
  private s3 = new S3Client({ region: config.AWS_REGION })
  private names: Record<Bucket, string> = { media: config.S3_MEDIA_BUCKET!, documents: config.S3_DOCUMENTS_BUCKET! }

  async put(bucket: Bucket, key: string, body: Readable, maxBytes: number, mime: string) {
    const m = meter(maxBytes)
    const pass = new PassThrough()
    const upload = new Upload({ client: this.s3, params: { Bucket: this.names[bucket], Key: key, Body: pass, ContentType: mime } })
    try {
      await Promise.all([pipeline(body, m.t, pass), upload.done()])
    } catch (e) {
      await upload.abort().catch(() => {})
      await this.remove(bucket, key).catch(() => {})
      throw e
    }
    return m.result()
  }

  async get(bucket: Bucket, key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.names[bucket], Key: key }))
    return { stream: r.Body as Readable, bytes: r.ContentLength ?? 0 }
  }

  async remove(bucket: Bucket, key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.names[bucket], Key: key }))
  }

  signedUrl(bucket: Bucket, key: string, filename: string, mime: string) {
    return getSignedUrl(this.s3, new GetObjectCommand({
      Bucket: this.names[bucket], Key: key, ResponseContentType: mime,
      ResponseContentDisposition: `inline; filename="${filename.replace(/[^\w.-]/g, '_')}"`,
    }), { expiresIn: 300 })
  }
}

export const storage: Storage = config.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalDiskStorage(join(process.cwd(), config.UPLOAD_DIR))
