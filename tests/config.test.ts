import { expect, test } from 'bun:test'
import { validateSetup } from '../server/config.ts'

const ok = { apiId: '1234567', apiHash: '0123456789abcdef0123456789abcdef' }

test('setup no longer needs a group: Keeps creates one after sign-in', () => {
  expect(validateSetup(ok)).toBeNull()
  expect(validateSetup({ ...ok, groupId: '' })).toBeNull()
})

test('a group ID, when given, still has to look like one', () => {
  expect(validateSetup({ ...ok, groupId: '-1001234567890' })).toBeNull()
  expect(validateSetup({ ...ok, groupId: '12345' })).toMatch(/-100/)
})

test('API ID and hash are still required', () => {
  expect(validateSetup({ apiHash: ok.apiHash })).toMatch(/API ID/)
  expect(validateSetup({ apiId: ok.apiId, apiHash: 'nope' })).toMatch(/hash/)
})
