import { describe, expect, test } from 'bun:test'
import { openDb } from '../server/db.ts'
import { FloodError, TgError, type Gateway } from '../server/gateway.ts'
import type { Snapshot } from '../server/parse.ts'
import { Pipeline } from '../server/pipeline.ts'

interface Msg {
  fingerprint: string
  fwdKey: string | null
  topicId: number
}

/** In-memory Telegram with knobs for every failure the pipeline must survive. */
class FakeTelegram implements Gateway {
  saved = new Map<number, Msg>()
  group = new Map<number, Msg>()
  origins = new Map<string, Msg>() // "peer:msg" -> original in its source chat
  sentRandom = new Map<string, number>()
  nextId = 1000
  calls: { name: string; t: number }[] = []
  floodOnce: Record<string, number> = {}
  failNext: Record<string, string> = {}
  tamper: Partial<Msg> | null = null
  hideCopies = false
  dropUpdates = false
  constructor(private clock: () => number) {}

  private hit(name: string) {
    this.calls.push({ name, t: this.clock() })
    if (this.floodOnce[name]) {
      const s = this.floodOnce[name]!
      delete this.floodOnce[name]
      throw new FloodError(s)
    }
    if (this.failNext[name]) {
      const c = this.failNext[name]!
      delete this.failNext[name]
      throw new TgError(c, true)
    }
  }

  nextTopic = 500
  async createTopic() {
    this.hit('createTopic')
    return this.nextTopic++
  }

  async forwardToTopic(ids: number[], topicId: number, randomIds: string[]) {
    this.hit('forward')
    if (randomIds.some((r) => this.sentRandom.has(r))) throw new TgError('RANDOM_ID_DUPLICATE', true)
    const out: Record<string, number> = {}
    ids.forEach((id, i) => {
      const src = this.saved.get(id)
      if (!src) throw new TgError('MESSAGE_ID_INVALID', true)
      const nid = this.nextId++
      this.group.set(nid, { ...src, topicId, ...(this.tamper ?? {}) })
      this.sentRandom.set(randomIds[i]!, nid)
      out[randomIds[i]!] = nid
    })
    return this.dropUpdates ? {} : out
  }
  async getGroupMessages(ids: number[]): Promise<(Snapshot | null)[]> {
    this.hit('getGroup')
    return ids.map((id) => {
      const m = this.group.get(id)
      return m && !this.hideCopies ? { id, ...m } : null
    })
  }
  async getSavedMessages(ids: number[]): Promise<(Snapshot | null)[]> {
    this.hit('getSaved')
    return ids.map((id) => {
      const m = this.saved.get(id)
      return m ? { id, ...m } : null
    })
  }
  async deleteFromSaved(ids: number[]) {
    this.hit('deleteSaved')
    ids.forEach((id) => this.saved.delete(id))
  }
  async deleteFromGroup(ids: number[]) {
    this.hit('deleteGroup')
    ids.forEach((id) => this.group.delete(id))
  }
  async restoreFromOrigin(peer: string, msg: number) {
    this.hit('restoreOrigin')
    const o = this.origins.get(`${peer}:${msg}`)
    if (!o) return null
    const nid = this.nextId++
    this.saved.set(nid, { ...o, topicId: 0 })
    return [nid]
  }
  notes: { topicId: number; replyTo: number; note: string; range: { from: number; till: number } | null; randomId: string }[] = []
  async postNote(topicId: number, replyTo: number, note: string, range: { from: number; till: number } | null, randomId: string) {
    this.hit('note')
    this.notes.push({ topicId, replyTo, note, range, randomId })
    return this.nextId++
  }
  pinned: number[] = []
  async pinInGroup(id: number) {
    this.hit('pin')
    this.pinned.push(id)
  }
  async restoreFromGroup(ids: number[]) {
    this.hit('restoreGroup')
    return ids.map((id) => {
      const nid = this.nextId++
      this.saved.set(nid, { ...this.group.get(id)!, topicId: 0 })
      return nid
    })
  }
  count(name: string) {
    return this.calls.filter((c) => c.name === name).length
  }
}

const GRACE = 120_000
const INTERVAL = 2000

function setup(opts: { dryRun?: boolean; ids?: number[]; grouped?: boolean } = {}) {
  let t = 1_000_000
  const clock = () => t
  const db = openDb(':memory:')
  const tg = new FakeTelegram(clock)
  const ids = opts.ids ?? [1]
  for (const id of ids) {
    const fp = `text ${id}␟␟photo:${id}`
    db.query(
      `INSERT INTO messages (id, saved_peer, date, grouped_id, kind, fingerprint, fwd_from_key, origin_peer, origin_msg)
       VALUES (?, '-1001', 0, ?, 'photo', ?, 'author1', '-1001', ?)`,
    ).run(id, opts.grouped ? 'g1' : null, fp, id + 500)
    tg.saved.set(id, { fingerprint: fp, fwdKey: 'author1', topicId: 0 })
    tg.origins.set(`-1001:${id + 500}`, { fingerprint: fp, fwdKey: 'author1', topicId: 0 })
  }
  db.query("INSERT INTO topics (id, title) VALUES (7, 'Movies')").run()
  const ingested: number[][] = []
  const make = () =>
    new Pipeline(
      db,
      tg,
      { graceMs: GRACE, writeIntervalMs: INTERVAL, readIntervalMs: 500, dryRun: !!opts.dryRun, now: clock, sleep: async (ms) => void (t += ms) },
      { onChange() {}, ingest: async (x) => void ingested.push(x) },
    )
  const p = make()
  /** Run the worker until idle, jumping the clock to the next due grace/cooldown. */
  async function drain(pipe = p, maxJump = Infinity) {
    for (let i = 0; i < 500; i++) {
      if (await pipe.step()) continue
      const g = db.query("SELECT MIN(grace_until) AS t FROM jobs WHERE state = 'grace' AND grace_until IS NOT NULL").get() as { t: number | null }
      const next = Math.min(g.t ?? Infinity, pipe.cooldownUntil > t ? pipe.cooldownUntil : Infinity)
      if (next === Infinity || next - t > maxJump) return
      t = next
    }
  }
  const status = (id: number) => (db.query('SELECT status FROM messages WHERE id = ?').get(id) as { status: string }).status
  const job = () => db.query('SELECT * FROM jobs ORDER BY id DESC LIMIT 1').get() as Record<string, unknown>
  return { db, tg, p, make, drain, status, job, clock, advance: (ms: number) => void (t += ms), ingested }
}

describe('move pipeline', () => {
  test('happy path: forward, verify all checks, wait grace, delete, confirm delete', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.drain(s.p, 0) // without letting grace pass
    expect(s.status(1)).toBe('grace')
    expect(s.tg.saved.has(1)).toBe(true)
    expect(s.tg.count('deleteSaved')).toBe(0)
    expect(JSON.parse(s.job().checks as string)).toEqual({ ids: true, exists: true, topic: true, content: true, author: true })
    await s.drain()
    expect(s.status(1)).toBe('done')
    expect(s.tg.saved.has(1)).toBe(false)
    expect([...s.tg.group.values()][0]!.topicId).toBe(7)
    expect(s.tg.count('getSaved')).toBe(1) // delete was verified
  })

  test('album moves in one forward call', async () => {
    const s = setup({ ids: [1, 2, 3], grouped: true })
    s.p.move([[3, 1, 2]], 7, 'Movies')
    await s.drain()
    expect(s.tg.count('forward')).toBe(1)
    expect(s.tg.count('deleteSaved')).toBe(1)
    expect(s.tg.saved.size).toBe(0)
    expect(s.tg.group.size).toBe(3)
  })

  for (const [name, tamper] of [
    ['wrong topic', { topicId: 99 }],
    ['different content', { fingerprint: 'changed' }],
    ['lost author header', { fwdKey: null }],
  ] as const) {
    test(`verification failure (${name}) never touches Saved`, async () => {
      const s = setup()
      s.tg.tamper = tamper
      s.p.move([[1]], 7, 'Movies')
      await s.drain()
      expect(s.status(1)).toBe('failed')
      expect(s.tg.saved.has(1)).toBe(true)
      expect(s.tg.count('deleteSaved')).toBe(0)
    })
  }

  test('copy not visible: retried, then failed, Saved untouched', async () => {
    const s = setup()
    s.tg.hideCopies = true
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.status(1)).toBe('failed')
    expect(s.tg.count('getGroup')).toBe(3)
    expect(s.tg.count('deleteSaved')).toBe(0)
  })

  test('missing new ids: marked unconfirmed, never deleted, retry refused', async () => {
    const s = setup()
    s.tg.dropUpdates = true
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.status(1)).toBe('failed')
    expect(String(s.job().error)).toStartWith('SENT_UNCONFIRMED')
    expect(s.p.retry(s.job().id as number)).toBe(false)
    expect(s.tg.saved.has(1)).toBe(true)
  })

  test('FLOOD_WAIT: honours the exact wait, doubles the interval, then succeeds', async () => {
    const s = setup()
    s.tg.floodOnce.forward = 30
    s.p.move([[1]], 7, 'Movies')
    const t0 = s.clock()
    await s.p.step()
    expect(s.p.cooldownUntil).toBeGreaterThanOrEqual(t0 + 30_000)
    expect(s.p.interval).toBe(INTERVAL * 2)
    expect(s.status(1)).toBe('moving')
    await s.drain()
    expect(s.status(1)).toBe('done')
    const fwd = s.tg.calls.filter((c) => c.name === 'forward')
    expect(fwd[1]!.t - fwd[0]!.t).toBeGreaterThanOrEqual(30_000)
  })

  test('writes are paced: never two writes closer than the interval', async () => {
    const s = setup({ ids: [1, 2, 3, 4] })
    s.p.move([[1], [2], [3], [4]], 7, 'Movies')
    await s.drain()
    const writes = s.tg.calls.filter((c) => c.name === 'forward' || c.name === 'deleteSaved')
    expect(writes.length).toBe(8)
    for (let i = 1; i < writes.length; i++) expect(writes[i]!.t - writes[i - 1]!.t).toBeGreaterThanOrEqual(INTERVAL)
  })

  test('permanent error (topic closed) fails without retry', async () => {
    const s = setup()
    s.tg.failNext.forward = 'TOPIC_CLOSED'
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.status(1)).toBe('failed')
    expect(s.job().error).toBe('TOPIC_CLOSED')
    expect(s.tg.count('forward')).toBe(1)
  })

  test('message deleted elsewhere is marked external', async () => {
    const s = setup()
    s.tg.saved.delete(1)
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.status(1)).toBe('external')
  })

  test('dry run forwards and verifies but never deletes', async () => {
    const s = setup({ dryRun: true })
    s.p.move([[1]], 7, 'Movies')
    s.advance(10 * GRACE)
    await s.drain()
    expect(s.status(1)).toBe('grace')
    expect(s.tg.count('deleteSaved')).toBe(0)
    // Turning dry run off later lets the grace window start and finish.
    const live = new Pipeline(s.db, s.tg, { graceMs: GRACE, writeIntervalMs: INTERVAL, dryRun: false, now: s.clock, sleep: async (ms) => s.advance(ms) }, { onChange() {}, ingest: async () => {} })
    await s.drain(live)
    expect(s.status(1)).toBe('done')
  })
})

describe('dry-run switch', () => {
  test('turning dry run off starts a fresh grace window, then deletes', async () => {
    const s = setup({ dryRun: true })
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.status(1)).toBe('grace')
    s.p.setDryRun(false)
    await s.drain(s.p, 0)
    expect(s.tg.count('deleteSaved')).toBe(0) // still inside the new grace window
    await s.drain()
    expect(s.status(1)).toBe('done')
  })

  test('turning dry run on pauses deletes already waiting in grace', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.drain(s.p, 0)
    s.p.setDryRun(true)
    s.advance(10 * GRACE)
    await s.drain()
    expect(s.status(1)).toBe('grace')
    expect(s.tg.count('deleteSaved')).toBe(0)
  })
})

describe('crash recovery', () => {
  test('crash before the send: resend with the journalled random id succeeds', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    s.db.query("UPDATE jobs SET state = 'forwarding', random_ids = '[\"42\"]'").run()
    const p2 = s.make()
    await s.drain(p2)
    expect(s.status(1)).toBe('done')
    expect(s.tg.group.size).toBe(1)
  })

  test('crash after the send: duplicate random id → unconfirmed, Saved untouched, no second copy', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.p.step() // forward happened
    s.db.query("UPDATE jobs SET state = 'forwarding', new_ids = NULL").run() // response lost
    const p2 = s.make()
    await s.drain(p2)
    expect(s.status(1)).toBe('failed')
    expect(s.tg.group.size).toBe(1)
    expect(s.tg.saved.has(1)).toBe(true)
  })

  for (const state of ['verifying', 'grace', 'deleting'] as const) {
    test(`crash in ${state}: resumes and finishes with verification`, async () => {
      const s = setup()
      s.p.move([[1]], 7, 'Movies')
      await s.drain(s.p, 0)
      s.db.query('UPDATE jobs SET state = ?').run(state)
      await s.drain(s.make())
      expect(s.status(1)).toBe('done')
      expect(s.tg.saved.has(1)).toBe(false)
      expect(s.tg.group.size).toBe(1)
    })
  }
})

describe('undo', () => {
  test('before sending: instant, no Telegram calls', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    s.p.undo()
    await s.drain()
    expect(s.status(1)).toBe('pending')
    expect(s.tg.calls.length).toBe(0)
  })

  test('during grace: deletes the copy, Saved untouched', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.drain(s.p, 0)
    s.p.undo()
    await s.drain()
    expect(s.status(1)).toBe('pending')
    expect(s.tg.group.size).toBe(0)
    expect(s.tg.saved.has(1)).toBe(true)
    expect(s.tg.count('deleteSaved')).toBe(0)
  })

  test('after delete: restores from the original chat and removes the topic copy', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    s.p.undo()
    await s.drain()
    expect(s.tg.count('restoreOrigin')).toBe(1)
    expect(s.tg.count('restoreGroup')).toBe(0)
    expect(s.tg.group.size).toBe(0)
    expect(s.tg.saved.size).toBe(1)
    expect(s.status(1)).toBe('restored')
    expect(s.ingested.length).toBe(1)
  })

  test('after delete, origin gone: falls back to the group copy', async () => {
    const s = setup()
    s.tg.origins.clear()
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    s.p.undo()
    await s.drain()
    expect(s.tg.count('restoreGroup')).toBe(1)
    expect(s.tg.saved.size).toBe(1)
    expect(s.tg.group.size).toBe(0)
  })

  test('delete action: waits grace; undo inside grace is instant', async () => {
    const s = setup()
    s.p.remove([[1]])
    await s.drain(s.p, 0)
    expect(s.status(1)).toBe('grace')
    s.p.undo()
    await s.drain()
    expect(s.status(1)).toBe('pending')
    expect(s.tg.saved.has(1)).toBe(true)
    expect(s.tg.calls.length).toBe(0)
  })

  test('keep is undoable', () => {
    const s = setup()
    s.p.keep([1])
    expect(s.status(1)).toBe('kept')
    s.p.undo()
    expect(s.status(1)).toBe('pending')
  })
})

describe('bookmarks', () => {
  test('a bookmarked move pins its copy in the topic', async () => {
    const s = setup({ ids: [1, 2] })
    s.db.query('UPDATE messages SET bookmarked = 1 WHERE id = 1').run()
    s.p.move([[1], [2]], 7, 'Movies')
    s.advance(10 * GRACE)
    await s.drain()
    expect(s.tg.count('pin')).toBe(1)
    expect(s.tg.group.has(s.tg.pinned[0]!)).toBe(true)
  })

  test('deleting a bookmarked message sends it to Review; deleting from Review deletes', async () => {
    const s = setup({ ids: [1, 2] })
    s.db.query('UPDATE messages SET bookmarked = 1 WHERE id = 1').run()
    s.p.remove([[1], [2]])
    s.advance(10 * GRACE)
    await s.drain()
    expect(s.status(1)).toBe('review')
    expect(s.status(2)).toBe('deleted')
    s.p.remove([[1]], true)
    s.advance(10 * GRACE)
    await s.drain()
    expect(s.status(1)).toBe('deleted')
  })

  test('undoing a delete brings Review items back to undecided', () => {
    const s = setup()
    s.db.query('UPDATE messages SET bookmarked = 1 WHERE id = 1').run()
    s.p.remove([[1]])
    expect(s.status(1)).toBe('review')
    s.p.undo()
    expect(s.status(1)).toBe('pending')
  })
})

describe('move notes', () => {
  test('a single move gets its note as a plain reply to the copy', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies', 'watch this later')
    await s.drain()
    expect(s.tg.notes.length).toBe(1)
    expect(s.tg.notes[0]!.note).toBe('watch this later')
    expect(s.tg.notes[0]!.range).toBeNull()
    expect(s.tg.group.has(s.tg.notes[0]!.replyTo)).toBe(true)
  })

  test('a batch note waits for the last copy, replies to the first, and links first and last', async () => {
    const s = setup({ ids: [1, 2, 3] })
    s.p.move([[1], [2], [3]], 7, 'Movies', 'trip photos')
    await s.drain()
    expect(s.tg.notes.length).toBe(1)
    const n = s.tg.notes[0]!
    const copies = [...s.tg.group.keys()].sort((a, b) => a - b)
    expect(n.replyTo).toBe(copies[0]!)
    expect(n.range).toEqual({ from: copies[0]!, till: copies[copies.length - 1]! })
    // The note is the last write: it came after every forward.
    const calls = s.tg.calls.map((c) => c.name)
    expect(calls.lastIndexOf('forward')).toBeLessThan(calls.indexOf('note'))
  })

  test('no note: nothing extra is sent', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.tg.count('note')).toBe(0)
  })
})

describe('undo a chosen message', () => {
  test('undoes the action that message was part of, not the latest one', async () => {
    const s = setup({ ids: [1, 2] })
    s.p.keep([1])
    s.p.keep([2])
    expect(s.p.undo(1)).toContain('Kept')
    expect(s.status(1)).toBe('pending')
    expect(s.status(2)).toBe('kept')
  })
})

describe('topic deleted in Telegram', () => {
  test('a copy that vanished during the grace window stops the delete', async () => {
    const s = setup()
    s.p.move([[1]], 7, 'Movies')
    await s.drain(s.p, 0)
    expect(s.status(1)).toBe('grace')
    s.tg.group.clear() // the topic (and the copy) deleted in Telegram
    s.advance(10 * GRACE)
    await s.drain()
    expect(s.status(1)).toBe('failed')
    expect(s.tg.count('deleteSaved')).toBe(0)
  })

  test('topicGone sends unfinished moves back to undecided and drops the topic', async () => {
    const s = setup({ dryRun: true })
    s.p.move([[1]], 7, 'Movies')
    await s.drain()
    expect(s.p.topicGone(7)).toBe(1)
    expect(s.status(1)).toBe('pending')
    expect(s.db.query('SELECT COUNT(*) AS n FROM topics WHERE id = 7').get()).toEqual({ n: 0 })
  })
})

describe('Keeps bin', () => {
  test('deleting your own note (no original chat) copies it to the bin first, and undo brings it back', async () => {
    const s = setup()
    s.db.query('UPDATE messages SET origin_peer = NULL, origin_msg = NULL WHERE id = 1').run()
    s.p.remove([[1]])
    await s.drain()
    expect(s.status(1)).toBe('deleted')
    expect(s.tg.saved.has(1)).toBe(false)
    expect(s.tg.count('createTopic')).toBe(1)
    const bin = Number((s.db.query("SELECT value FROM kv WHERE key = 'bin_topic'").get() as { value: string }).value)
    const copies = [...s.tg.group.values()].filter((m) => m.topicId === bin)
    expect(copies).toHaveLength(1)
    // Undo restores it from the bin copy, and removes the copy.
    await s.p.undo()
    await s.drain()
    expect(s.ingested.flat().length).toBe(1)
    expect([...s.tg.group.values()].filter((m) => m.topicId === bin)).toHaveLength(0)
  })

  test('a delete whose original chat still exists needs no bin copy', async () => {
    const s = setup()
    s.p.remove([[1]])
    await s.drain()
    expect(s.status(1)).toBe('deleted')
    expect(s.tg.count('createTopic')).toBe(0)
    expect(s.tg.group.size).toBe(0)
  })

  test('if the bin copy cannot be checked, Saved is left untouched', async () => {
    const s = setup()
    s.db.query('UPDATE messages SET origin_peer = NULL, origin_msg = NULL WHERE id = 1').run()
    s.tg.tamper = { fingerprint: 'something else' }
    s.p.remove([[1]])
    await s.drain()
    expect(s.tg.saved.has(1)).toBe(true)
    expect((s.job().error as string) ?? '').toContain('safety copy')
  })
})
