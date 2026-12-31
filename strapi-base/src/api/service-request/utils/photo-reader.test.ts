import assert from 'node:assert/strict'
import test from 'node:test'
import { createPhotoReader } from './photo-reader.ts'

const id = 'abcdefghijklmnopqrstuvwx'
const jpg = Buffer.from([255, 216, 255, 217])
const row = { documentId: id, atelier_photo_count: 2, customer: { id: 1, email: 'atelier-a@example.invalid' }, customer_watch: { customer: { id: 1 } } }
const photo = { request: { documentId: id }, customer: { id: 1 }, position: 0, content: jpg.toString('base64') }
const users: Record<number, any> = {
  1: { id: 1, email: 'atelier-a@example.invalid', role: { name: 'Authenticated' }, confirmed: true, blocked: false },
  2: { id: 2, email: 'atelier-b@example.invalid', role: { name: 'Authenticated' }, confirmed: true, blocked: false },
  3: { id: 3, email: 'atelier-pro@example.invalid', role: { name: 'Atelier' }, confirmed: true, blocked: false },
  4: { id: 4, email: 'real@example.com', role: { name: 'Atelier' }, confirmed: true, blocked: false },
}
function context(userId: number, position = '0', strategy = 'users-permissions') {
  const ctx: any = {
    state: { user: { id: userId }, auth: { strategy: { name: strategy } } },
    params: { id, position }, headers: {}, status: 0, body: undefined,
    set(key: string, value: string) { this.headers[key] = value },
    notFound() { this.status = 404 },
    unauthorized() { this.status = 401 },
  }
  return ctx
}

test('photo reader denies other client, guests, unapproved roles and cross-linked records', async () => {
  const previous = { enabled: process.env.ATELIER_REQUESTS_ENABLED, environment: process.env.RAILWAY_ENVIRONMENT_NAME }
  process.env.ATELIER_REQUESTS_ENABLED = 'true'
  process.env.RAILWAY_ENVIRONMENT_NAME = 'staging'
  try {
    let calls = 0
    let returnedPhoto = photo
    const reader = createPhotoReader({
      findUser: async id => users[id],
      findRequest: async () => row, // Deliberately ignores filters; reader must still reject mismatched owner.
      findPhoto: async () => { calls++; return returnedPhoto },
    })
    for (const [user, status] of [[2, 404], [0, 401], [4, 404]]) {
      const ctx = context(user)
      await reader.readPhoto(ctx)
      assert.equal(ctx.status, status)
      assert.equal(ctx.body, undefined)
    }
    const token = context(1, '0', 'api-token')
    await reader.readPhoto(token)
    assert.equal(token.status, 401)
    const outOfRange = context(1, '2')
    await reader.readPhoto(outOfRange)
    assert.equal(outOfRange.status, 404)
    assert.equal(calls, 0)
    for (const user of [1, 3]) {
      const ctx = context(user)
      await reader.readPhoto(ctx)
      assert.equal(ctx.status, 200)
      assert.deepEqual(ctx.body, jpg)
      assert.equal(ctx.headers['Cache-Control'], 'private, no-store, max-age=0')
    }
    returnedPhoto = { ...photo, customer: { id: 2 } }
    const wrongOwner = context(1)
    await reader.readPhoto(wrongOwner)
    assert.equal(wrongOwner.status, 404)
    process.env.RAILWAY_ENVIRONMENT_NAME = 'production'
    const prod = context(3)
    await reader.readPhoto(prod)
    assert.equal(prod.status, 404)
  } finally {
    if (previous.enabled === undefined) delete process.env.ATELIER_REQUESTS_ENABLED
    else process.env.ATELIER_REQUESTS_ENABLED = previous.enabled
    if (previous.environment === undefined) delete process.env.RAILWAY_ENVIRONMENT_NAME
    else process.env.RAILWAY_ENVIRONMENT_NAME = previous.environment
  }
})
