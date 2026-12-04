import { expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { candidates, listRules, matches, migrateRules, namePattern, unitsOf } from '../server/rules.ts'

function db() {
  const d = new Database(':memory:')
  d.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, grouped_id TEXT, link_url TEXT, file_name TEXT, fwd_author TEXT, status TEXT NOT NULL DEFAULT 'pending', topic_id INTEGER)`)
  migrateRules(d)
  return d
}

test('file names with dates share a pattern', () => {
  expect(namePattern('image_2022-12-11_20-24-33.png')).toBe('image .png')
  expect(namePattern('image_2023-01-02_09-10-11.PNG')).toBe('image .png')
  expect(namePattern('12.png')).toBeNull()
  expect(namePattern('show.S01E02.1080p.mkv')).toBe('show .mkv')
  expect(namePattern('[grp7] Harbor Lights S2 - 01.mkv')).toBe('grp7 harbor lights .mkv')
  expect(namePattern('[grp7] Harbor Lights S2 - 02.mkv')).toBe('grp7 harbor lights .mkv')
})

test('5+ repeats become a candidate with the topic most of them went to', () => {
  const d = db()
  const ins = d.query('INSERT INTO messages (id, link_url, status, topic_id) VALUES (?, ?, ?, ?)')
  for (let i = 1; i <= 6; i++) ins.run(i, `https://github.com/a/${i}`, 'pending', null)
  ins.run(7, 'https://www.github.com/x', 'done', 42)
  ins.run(9, 'https://github.com/y', 'done', 42)
  ins.run(8, 'https://example.com', 'pending', null)
  const c = candidates(d)
  expect(c).toHaveLength(1)
  expect(c[0]).toMatchObject({ kind: 'site', value: 'github.com', pending: 6, topicId: 42 })
  expect(matches(d, { kind: 'site', value: 'github.com' })).toEqual([1, 2, 3, 4, 5, 6])
})

test('fewer than 5 is not a candidate, and dismissed ones are not asked again', () => {
  const d = db()
  for (let i = 1; i <= 5; i++) d.query("INSERT INTO messages (id, fwd_author) VALUES (?, 'News')").run(i)
  expect(candidates(d)).toHaveLength(1)
  d.query("INSERT INTO rule_dismissed VALUES ('author', 'News')").run()
  expect(candidates(d)).toHaveLength(0)
})

test('albums move as one unit', () => {
  const d = db()
  d.query("INSERT INTO messages (id, grouped_id) VALUES (1, 'g'), (2, 'g'), (3, NULL)").run()
  expect(unitsOf(d, [1, 2, 3])).toEqual([[1, 2], [3]])
})

test('a delete rule lists its pending matches and stops the suggestion', () => {
  const d = db()
  for (let i = 1; i <= 5; i++) d.query("INSERT INTO messages (id, fwd_author) VALUES (?, 'Spam')").run(i)
  d.query("INSERT INTO messages (id, fwd_author, status) VALUES (6, 'Spam', 'done')").run()
  d.query("INSERT INTO rules (kind, value, topic_id, mode, created) VALUES ('author', 'Spam', 0, 'delete', 1)").run()
  const [r] = listRules(d)
  expect(r).toMatchObject({ mode: 'delete', ids: [1, 2, 3, 4, 5] })
  expect(candidates(d)).toHaveLength(0)
})
