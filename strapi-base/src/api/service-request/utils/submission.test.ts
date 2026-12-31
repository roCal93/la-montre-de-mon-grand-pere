import assert from 'node:assert/strict'
import test from 'node:test'
import { parseSubmission, watchLabel } from './submission.ts'

const base = { type: 'reparation', description: 'La montre ne fonctionne plus.' }
const submission_id = '8b9dd390-ad82-4ede-8b62-57398a16a9d2'
const documentId = 'abcdefghijklmnopqrstuvwx'

test('legacy payload from Next.js is compatible', () => {
  assert.deepEqual(parseSubmission({ ...base, watch_description: 'Dossier', watch_file: { connect: [{ documentId }] } }), {
    data: { ...base, kind: 'legacy', watchFileDocumentId: documentId },
  })
})

test('new watch trims and projects only identification fields', () => {
  assert.deepEqual(parseSubmission({ ...base, submission_id, new_watch: { marque: '  Eterna ', modele: ' ' } }), {
    data: { ...base, kind: 'new', submissionId: submission_id, watch: { marque: 'Eterna' } },
  })
})

test('unknown watch is allowed when identification is not known', () => {
  assert.ok('data' in parseSubmission({ ...base, submission_id, new_watch: {} }))
  assert.equal(watchLabel({}), 'Montre à identifier')
})

test('existing private watch can be selected with a documentId', () => {
  assert.deepEqual(parseSubmission({ ...base, submission_id, customer_watch_document_id: documentId }), {
    data: { ...base, kind: 'existing', submissionId: submission_id, customerWatchDocumentId: documentId },
  })
})

test('reject forged fields and legacy relation payloads', () => {
  for (const extra of [
    { customer: 3 }, { status: 'accepted' }, { admin_response: 'forged' },
    { customer_watch: { connect: [documentId] } }, { photos: [42] },
  ]) {
    assert.ok('error' in parseSubmission({ ...base, watch_file: { connect: [{ documentId }] }, ...extra }))
  }
  assert.ok('error' in parseSubmission({ ...base, watch_file: { connect: [{ documentId }, { documentId }] } }))
  assert.ok('error' in parseSubmission({ ...base, watch_file: { connect: [{ documentId, id: 3 }] } }))
})

test('reject ambiguous or missing watch selectors', () => {
  assert.ok('error' in parseSubmission(base))
  assert.ok('error' in parseSubmission({ ...base, submission_id, watch_file: documentId, new_watch: {} }))
})

test('reject malformed input, invalid idempotency keys and oversized values', () => {
  for (const payload of [
    { ...base, submission_id: 'not-a-uuid', new_watch: {} },
    { ...base, submission_id, new_watch: { customer: 3 } },
    { ...base, submission_id, new_watch: { marque: 'x'.repeat(121) } },
    { ...base, description: 'short', submission_id, new_watch: {} },
    { ...base, type: 'retour_garantie', submission_id, new_watch: {} },
  ]) assert.ok('error' in parseSubmission(payload))
})

test('valid photo payload travels with the idempotent submission', () => {
  const request_photos = ['/9j/AAAAAAECAwQF', '/9j/AAAAAAECAwQG']
  assert.deepEqual(parseSubmission({ ...base, submission_id, request_photos, new_watch: {} }), {
    data: { ...base, photos: request_photos, kind: 'new', submissionId: submission_id, watch: {} },
  })
  assert.ok('data' in parseSubmission({ ...base, submission_id, request_photos, watch_file: documentId }))
  for (const photos of [[], [request_photos[0]], Array(9).fill(request_photos[0]), ['https://example.test/photo', request_photos[1]], [1, 2]]) {
    assert.ok('error' in parseSubmission({ ...base, submission_id, request_photos: photos, new_watch: {} }))
  }
})
