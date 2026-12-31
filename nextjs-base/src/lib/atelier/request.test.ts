import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  parseAtelierSubmission,
  privateWatchesFromRequests,
  submissionAttempt,
  toStrapiSubmission,
} from './request'
import { isAtelierPreviewEnabled, isAtelierTestAccount } from './preview'

const id = 'abcdefghijklmnopqrstuvwx'
const uuid = '9e199f0b-4f19-4b13-88f3-9f74109b76ca'
const request_photos = ['/9j/AAAAAAECAwQF', '/9j/AAAAAAECAwQG']
const base = { type: 'reparation', description: 'La montre ne fonctionne plus.', request_photos }

describe('Atelier preview contract', () => {
  it('normalizes new watch fields and maps to the Strapi contract', () => {
    const result = parseAtelierSubmission({
      ...base, kind: 'new', submission_id: uuid,
      new_watch: { marque: ' Eterna ', calibre: 'ETA 2671', modele: ' ' },
    })
    assert.ok(result)
    assert.deepEqual(toStrapiSubmission(result), {
      ...base, submission_id: uuid, new_watch: { marque: 'Eterna', calibre: 'ETA 2671' },
    })
  })

  it('allows a watch that is not yet identified', () => {
    assert.ok(parseAtelierSubmission({ ...base, kind: 'new', new_watch: {}, submission_id: uuid }))
  })

  it('maps existing private and historical watches separately', () => {
    const existing = parseAtelierSubmission({ ...base, kind: 'existing', customer_watch_document_id: id, submission_id: uuid })
    const historical = parseAtelierSubmission({ ...base, kind: 'legacy', watch_file_document_id: id, submission_id: uuid })
    assert.ok(existing)
    assert.ok(historical)
    assert.deepEqual(toStrapiSubmission(existing), { ...base, customer_watch_document_id: id, submission_id: uuid })
    assert.deepEqual(toStrapiSubmission(historical), { ...base, submission_id: uuid, watch_file: { connect: [{ documentId: id }] } })
  })

  it('rejects forged ownership, status and arbitrary relation objects', () => {
    const good = { ...base, kind: 'existing', customer_watch_document_id: id, submission_id: uuid }
    for (const extra of [{ customer: 10 }, { status: 'accepted' }, { photos: [1] }, { watch_file: { connect: [id] } }, { customer_watch_document_id: '../users' }]) {
      assert.equal(parseAtelierSubmission({ ...good, ...extra }), null)
    }
  })

  it('rejects malformed selections, oversized fields and new-watch warranty', () => {
    const good = { ...base, kind: 'new', new_watch: {}, submission_id: uuid }
    for (const extra of [
      { submission_id: 'x' }, { description: 'short' }, { description: 'x'.repeat(2001) },
      { new_watch: { customer: 2 } }, { new_watch: { marque: 'x'.repeat(121) } },
      { type: 'retour_garantie' }, { customer_watch_document_id: id },
    ]) assert.equal(parseAtelierSubmission({ ...good, ...extra }), null)
  })

  it('requires two to eight bounded JPEG payloads, with no arbitrary URLs or media IDs', () => {
    const good = { ...base, kind: 'new', new_watch: {}, submission_id: uuid }
    for (const photos of [undefined, [], [request_photos[0]], Array(9).fill(request_photos[0]), ['https://example.test/a.jpg', request_photos[1]], ['data:image/jpeg;base64,' + request_photos[0], request_photos[1]], ['/9j/' + 'A'.repeat(500000), request_photos[1]]]) {
      assert.equal(parseAtelierSubmission({ ...good, request_photos: photos }), null)
    }
    assert.ok(parseAtelierSubmission(good))
  })

  it('deduplicates watches from the authenticated request list', () => {
    const watch = { documentId: id, reference: 'MGP-M-test', marque: 'Eterna' }
    assert.deepEqual(privateWatchesFromRequests([{ customer_watch: watch }, { customer_watch: watch }, {}, { customer_watch: null }]), [watch])
  })

  it('keeps the idempotency key after an unchanged retry', () => {
    const a = submissionAttempt(null, base, () => uuid)
    const retry = submissionAttempt(a, { ...base }, () => 'different')
    assert.equal(retry.id, uuid)
    assert.equal(submissionAttempt(a, { ...base, type: 'autre' }, () => 'different').id, 'different')
  })

  it('fails closed except for the designated preview, flag and staging URL', () => {
    const env = {
      VERCEL_ENV: 'preview', ATELIER_PREVIEW_ENABLED: 'true',
      NEXT_PUBLIC_STRAPI_URL: 'https://strapi-staging-staging-69ae.up.railway.app',
    }
    assert.equal(isAtelierPreviewEnabled(env), true)
    assert.equal(isAtelierPreviewEnabled({ ...env, VERCEL_ENV: 'production' }), false)
    assert.equal(isAtelierPreviewEnabled({ ...env, ATELIER_PREVIEW_ENABLED: 'false' }), false)
    assert.equal(isAtelierPreviewEnabled({ ...env, NEXT_PUBLIC_STRAPI_URL: 'https://example.com' }), false)
    assert.equal(isAtelierPreviewEnabled({}), false)
    assert.equal(isAtelierTestAccount('atelier-a@example.invalid'), true)
    assert.equal(isAtelierTestAccount('atelier-b@example.invalid'), true)
    assert.equal(isAtelierTestAccount('real@example.com'), false)
  })
})
