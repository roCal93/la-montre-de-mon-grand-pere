import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { sanitizePhotos } from './photo-storage.ts'

test('decodes JPEG and strips metadata, rejects disguised and oversized images', async () => {
  const source = sharp({ create: { width: 40, height: 40, channels: 3, background: '#ffffff' } })
  const jpeg = await source.clone().jpeg().withMetadata().toBuffer()
  const photos = await sanitizePhotos([jpeg.toString('base64')])
  assert.ok(photos)
  const metadata = await sharp(Buffer.from(photos[0], 'base64')).metadata()
  assert.equal(metadata.format, 'jpeg')
  assert.equal(metadata.exif, undefined)
  const png = await source.clone().png().toBuffer()
  assert.equal(await sanitizePhotos([png.toString('base64')]), null)
  assert.equal(await sanitizePhotos(['/9j/AAAAAAECAwQF']), null)
  const large = await sharp({ create: { width: 1601, height: 100, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()
  assert.equal(await sanitizePhotos([large.toString('base64')]), null)
})
