import { env } from '../lib/env.js'

/**
 * Phase 1 storage stub. Cloudflare R2 signed URLs go here.
 * Public asset URLs are returned by joining R2_PUBLIC_BASE_URL with a key.
 * Wire up @aws-sdk/client-s3 for signed uploads when admin asset upload lands.
 */
export class StorageService {
  static publicUrl(key: string): string {
    const base = env.R2_PUBLIC_BASE_URL?.replace(/\/$/, '') ?? ''
    return base ? `${base}/${key.replace(/^\//, '')}` : `/${key}`
  }
}
