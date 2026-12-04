import { expect, test } from 'bun:test'
import { sameContent } from '../server/parse.ts'

test('a dropped link preview still counts as the same content', () => {
  const original = 'https://instagram.com/reel/x\n\nMeet Joe Black␟messageEntityUrl:0:28␟web'
  expect(sameContent(original, 'https://instagram.com/reel/x\n\nMeet Joe Black␟messageEntityUrl:0:28␟')).toBe(true)
  expect(sameContent(original, original)).toBe(true)
})

test('different text, entities or files never match', () => {
  expect(sameContent('hello␟␟web', 'hello!␟␟web')).toBe(false)
  expect(sameContent('a␟messageEntityBold:0:1␟', 'a␟␟')).toBe(false)
  expect(sameContent('␟␟photo:1', '␟␟photo:2')).toBe(false)
  expect(sameContent('␟␟photo:1', '␟␟')).toBe(false)
})
