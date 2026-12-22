import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NotFound } from '@world-building/core';

/**
 * Files in the bucket "world-building-content-<account>". A file is written once and never changed:
 *
 *   worlds/<world id>/pages/<page id>/<time>-<random>.md    one per entry in a page's history
 *   worlds/<world id>/images/<image id>.<png|jpg|webp|gif>
 *
 * Keys hold ids and not names, so renaming or moving a page never touches a file. Records in the
 * table point to the files, so a backup of the table alone brings back every text and image.
 */
export const pageKey = (worldId: string, pageId: string, file: string) => `worlds/${worldId}/pages/${pageId}/${file}.md`;
export const imageKey = (worldId: string, imageId: string, ext: string) => `worlds/${worldId}/images/${imageId}.${ext}`;

export interface FileInfo { name: string; size: number; at: string }
export interface Files {
  get(key: string): Promise<Buffer>;
  put(key: string, body: Buffer | string, type: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** Size and type, or undefined when there is no such file. */
  head(key: string): Promise<{ size: number; type?: string } | undefined>;
  list(prefix: string): Promise<FileInfo[]>;
  /** A link that shows the file for an hour. */
  url(key: string): Promise<string>;
  /** A link the browser can upload this file to, for 10 minutes. */
  uploadUrl(key: string, type: string, size: number): Promise<string>;
}

export class S3Files implements Files {
  constructor(private readonly bucket: string, private readonly s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' })) {}
  static fromEnv(name: 'CONTENT_BUCKET' | 'BACKUP_BUCKET') {
    const bucket = process.env[name];
    if (!bucket) throw new Error(`${name} is not set`);
    return new S3Files(bucket);
  }
  async get(key: string) {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key })).catch((e: { name?: string }) => {
      if (e.name === 'NoSuchKey') throw new NotFound('That file does not exist.');
      throw e;
    });
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async put(key: string, body: Buffer | string, type: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: type, CacheControl: 'private, max-age=31536000, immutable' }));
  }
  async remove(key: string) { await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })); }
  async head(key: string) {
    try {
      const r = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { size: r.ContentLength ?? 0, type: r.ContentType };
    } catch (e) {
      if ((e as { name?: string }).name === 'NotFound') return undefined;
      throw e;
    }
  }
  async list(prefix: string) {
    const out: FileInfo[] = [];
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) out.push({ name: o.Key!.slice(prefix.length), size: o.Size ?? 0, at: o.LastModified?.toISOString() ?? '' });
      token = r.NextContinuationToken;
    } while (token);
    return out;
  }
  url(key: string) { return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: 3600 }); }
  uploadUrl(key: string, type: string, size: number) {
    return getSignedUrl(this.s3, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: type, ContentLength: size }), { expiresIn: 600, signableHeaders: new Set(['content-type', 'content-length', 'host']) });
  }
}

/** Files in memory, for tests. */
export class MemoryFiles implements Files {
  readonly files = new Map<string, { body: Buffer; type: string; at: string }>();
  async get(key: string) { const f = this.files.get(key); if (!f) throw new NotFound('That file does not exist.'); return f.body; }
  async put(key: string, body: Buffer | string, type: string) { this.files.set(key, { body: Buffer.from(body), type, at: new Date().toISOString() }); }
  async remove(key: string) { this.files.delete(key); }
  async head(key: string) { const f = this.files.get(key); return f && { size: f.body.length, type: f.type }; }
  async list(prefix: string) { return [...this.files].filter(([k]) => k.startsWith(prefix)).map(([k, f]) => ({ name: k.slice(prefix.length), size: f.body.length, at: f.at })); }
  async url(key: string) { return `/files/${key}`; }
  async uploadUrl(key: string, _type: string, _size: number) { return `/files/${key}`; }
}

/** Files in a folder on this computer, for local runs. */
export class DiskFiles implements Files {
  constructor(private readonly dir: string) {}
  private at(key: string) {
    const p = path.resolve(this.dir, key);
    if (!p.startsWith(path.resolve(this.dir) + path.sep)) throw new NotFound('That file does not exist.');
    return p;
  }
  async get(key: string) { return readFile(this.at(key)).catch(() => { throw new NotFound('That file does not exist.'); }); }
  async put(key: string, body: Buffer | string, _type: string) { const p = this.at(key); await mkdir(path.dirname(p), { recursive: true }); await writeFile(p, body); }
  async remove(key: string) { await rm(this.at(key), { force: true }); }
  async head(key: string) { return stat(this.at(key)).then((s) => ({ size: s.size }), () => undefined); }
  async list(prefix: string) {
    const names = await readdir(this.at(prefix)).catch(() => [] as string[]);
    return Promise.all(names.map(async (name) => { const s = await stat(this.at(prefix + name)); return { name, size: s.size, at: s.mtime.toISOString() }; }));
  }
  async url(key: string) { return `/files/${key}`; }
  async uploadUrl(key: string, _type: string, _size: number) { return `/files/${key}`; }
}
