import type { Database } from 'bun:sqlite'
import { FloodError, TgError, type Gateway } from './gateway.ts'
import { sameContent } from './parse.ts'
import type { JobRow, JobState, MessageRow, MsgStatus } from './db.ts'

export interface PipelineOptions {
  graceMs: number
  writeIntervalMs: number
  dryRun: boolean
  readIntervalMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/** Pinned at the top of the Keeps bin topic. */
export const BIN_DESCRIPTION =
  'Safety copies made by Keeps. When you delete a message that Keeps could not otherwise bring back (a note you wrote yourself, or one whose original chat is gone), it is copied here first, so Undo always works. Empty it from Keeps: Settings, Keeps bin.'

export interface Hooks {
  onChange(): void
  /** Index messages that undo brought back into Saved. */
  ingest(ids: number[]): Promise<void>
  /** Post and pin a new topic's description (the Keeps bin explains itself). */
  describeTopic?(topicId: number, description: string): Promise<unknown>
}

export interface Toast {
  actionId: number
  kind: 'move' | 'delete' | 'keep' | 'undo' | 'review'
  count: number
  /** Topic title for moves, the undone action's label for undo. */
  label: string | null
  state: 'queued' | 'moving' | 'grace' | 'done' | 'failed' | 'undone' | 'kept'
  graceUntil: number | null
  error?: string
}

const MAX_INTERVAL = 60_000
const MAX_ATTEMPTS = 3

const parse = <T>(s: string | null, fallback: T): T => (s ? (JSON.parse(s) as T) : fallback)

/**
 * The move pipeline. One job = one message or one album.
 *
 *   move:   queued → forwarding → verifying → grace → deleting → done
 *   delete: queued → grace → deleting → done
 *   undo:   queued → done (after reversing its ref job as far as it got)
 *
 * Saved is only touched in `deleting`, which is reachable only from `grace`,
 * which a move reaches only after every verification check passed.
 */
export class Pipeline {
  cooldownUntil = 0
  interval: number
  toast: Toast | null = null
  private streak = 0
  private lastWrite = 0
  private lastRead = 0
  private attempts = new Map<number, number>()
  private wakeFn: (() => void) | null = null
  private stopped = false
  private now: () => number
  private sleep: (ms: number) => Promise<void>

  constructor(
    private db: Database,
    private gw: Gateway,
    private opts: PipelineOptions,
    private hooks: Hooks,
  ) {
    this.interval = opts.writeIntervalMs
    this.now = opts.now ?? Date.now
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    // Each move remembers whether it was sent without the sender's name, so its checks match.
    try {
      this.db.exec('ALTER TABLE jobs ADD COLUMN drop_author INTEGER NOT NULL DEFAULT 0')
    } catch {
      // already there
    }
    // Crash recovery: anything mid-write resumes from its journalled state.
    if (!opts.dryRun) {
      this.db.query("UPDATE jobs SET grace_until = ? WHERE state = 'grace' AND grace_until IS NULL").run(this.now() + opts.graceMs)
    }
  }

  /** "Forward without the sender's name": copies show as sent by you, with no "Forwarded from" line. */
  dropAuthor(): boolean {
    return (this.db.query("SELECT value FROM kv WHERE key = 'drop_author'").get() as { value: string } | null)?.value === '1'
  }
  setDropAuthor(on: boolean): void {
    this.db.query("INSERT INTO kv (key, value) VALUES ('drop_author', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? '1' : '0')
    this.hooks.onChange()
  }

  // ---------------------------------------------------------------- decisions
  private newAction(kind: string, label: string, ids: number[]): number {
    const r = this.db
      .query('INSERT INTO actions (kind, label, msg_ids, created) VALUES (?, ?, ?, ?) RETURNING id')
      .get(kind, label, JSON.stringify(ids), this.now()) as { id: number }
    return r.id
  }

  private setStatus(ids: number[], status: MsgStatus, topicId?: number | null): void {
    const q =
      topicId === undefined
        ? this.db.query(`UPDATE messages SET status = ? WHERE id IN (${ids.map(() => '?').join(',')})`)
        : this.db.query(`UPDATE messages SET status = ?, topic_id = ? WHERE id IN (${ids.map(() => '?').join(',')})`)
    if (topicId === undefined) q.run(status, ...ids)
    else q.run(status, topicId, ...ids)
  }

  private insertJob(actionId: number, kind: 'move' | 'delete' | 'undo', ids: number[], topicId: number | null, refJob: number | null = null): number {
    const t = this.now()
    const r = this.db
      .query(
        `INSERT INTO jobs (action_id, kind, msg_ids, topic_id, state, ref_job, created, updated, drop_author)
         VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?) RETURNING id`,
      )
      .get(actionId, kind, JSON.stringify(ids), topicId, refJob, t, t, kind === 'move' && this.dropAuthor() ? 1 : 0) as { id: number }
    return r.id
  }

  move(units: number[][], topicId: number, topicTitle: string, note?: string | null): number {
    const all = units.flat()
    const actionId = this.newAction('move', `Moved ${all.length} to ${topicTitle}`, all)
    if (note?.trim()) this.db.query('UPDATE actions SET note = ? WHERE id = ?').run(note.trim().slice(0, 4000), actionId)
    this.db.transaction(() => {
      for (const u of units) {
        this.insertJob(actionId, 'move', [...u].sort((a, b) => a - b), topicId)
        this.setStatus(u, 'queued', topicId)
      }
      this.db.query('UPDATE topics SET last_used = ? WHERE id = ?').run(this.now(), topicId)
    })()
    this.toast = { actionId, kind: 'move', count: all.length, label: topicTitle, state: 'queued', graceUntil: null }
    this.poke()
    return actionId
  }

  /** True when any of these messages is bookmarked. */
  private bookmarked(ids: number[]): boolean {
    if (!ids.length) return false
    const r = this.db.query(`SELECT 1 FROM messages WHERE bookmarked = 1 AND id IN (${ids.map(() => '?').join(',')}) LIMIT 1`).get(...ids)
    return !!r
  }

  /**
   * Delete from Saved. Bookmarked units are not deleted: they go to Review instead,
   * unless `confirmed` (the user is deleting from Review itself).
   */
  remove(units: number[][], confirmed = false): number {
    const all = units.flat()
    const held = confirmed ? [] : units.filter((u) => this.bookmarked(u))
    const go = units.filter((u) => !held.includes(u))
    const actionId = this.newAction('delete', `Deleted ${all.length}`, all)
    this.db.transaction(() => {
      for (const u of go) {
        this.insertJob(actionId, 'delete', [...u].sort((a, b) => a - b), null)
        this.setStatus(u, 'queued', null)
      }
      for (const u of held) this.setStatus(u, 'review', null)
    })()
    const nGo = go.flat().length
    const nHeld = held.flat().length
    this.toast = nGo
      ? { actionId, kind: 'delete', count: nGo, label: nHeld ? `${nHeld} bookmarked sent to Review` : null, state: 'queued', graceUntil: null }
      : { actionId, kind: 'review', count: nHeld, label: null, state: 'kept', graceUntil: null }
    this.poke()
    return actionId
  }

  keep(ids: number[]): number {
    const actionId = this.newAction('keep', `Kept ${ids.length} in Saved`, ids)
    this.setStatus(ids, 'kept', null)
    this.toast = { actionId, kind: 'keep', count: ids.length, label: null, state: 'kept', graceUntil: null }
    this.hooks.onChange()
    return actionId
  }

  /** Undo the most recent action that has not been undone. */
  /** Undo the most recent action, or with `messageId`, the latest action that message was part of. */
  undo(messageId?: number): string | null {
    const action = (
      messageId
        ? this.db
            .query("SELECT a.* FROM actions a, json_each(a.msg_ids) e WHERE a.undone = 0 AND a.kind != 'undo' AND e.value = ? ORDER BY a.id DESC LIMIT 1")
            .get(messageId)
        : this.db.query("SELECT * FROM actions WHERE undone = 0 AND kind != 'undo' ORDER BY id DESC LIMIT 1").get()
    ) as { id: number; kind: string; label: string; msg_ids: string } | null
    if (!action) return null
    this.db.query('UPDATE actions SET undone = 1 WHERE id = ?').run(action.id)
    // A note already posted under the copies goes with them.
    const noteId = (this.db.query('SELECT note_id FROM actions WHERE id = ?').get(action.id) as { note_id: number | null } | null)?.note_id
    if (noteId && noteId > 0) void this.write(() => this.gw.deleteFromGroup([noteId])).catch(() => {})
    // Messages this action held in Review go straight back to undecided.
    const held = parse<number[]>(action.msg_ids, [])
    if (held.length) this.db.query(`UPDATE messages SET status = 'pending' WHERE status = 'review' AND id IN (${held.map(() => '?').join(',')})`).run(...held)
    if (action.kind === 'keep') {
      this.setStatus(parse<number[]>(action.msg_ids, []), 'pending', null)
      this.toast = { actionId: action.id, kind: 'undo', count: 0, label: action.label, state: 'undone', graceUntil: null }
      this.hooks.onChange()
      return action.label
    }
    const jobs = this.db.query('SELECT * FROM jobs WHERE action_id = ? AND kind != ?').all(action.id, 'undo') as JobRow[]
    this.db.transaction(() => {
      for (const j of jobs) {
        const ids = parse<number[]>(j.msg_ids, [])
        if (j.state === 'queued' || (j.kind === 'delete' && j.state === 'grace') || (j.state === 'failed' && !j.new_ids)) {
          // Nothing reached Telegram (or nothing to reverse there): instant.
          this.setJob(j.id, j.state === 'failed' ? 'undone' : 'cancelled')
          this.setStatus(ids, 'pending', null)
        } else if (j.state !== 'cancelled' && j.state !== 'undone') {
          this.insertJob(action.id, 'undo', ids, j.topic_id, j.id)
        }
      }
    })()
    this.toast = { actionId: action.id, kind: 'undo', count: 0, label: action.label, state: 'moving', graceUntil: null }
    this.poke()
    return action.label
  }

  /** Retry a failed job. Jobs whose copy may already exist are re-verified, never re-sent. */
  retry(jobId: number): boolean {
    const j = this.job(jobId)
    if (!j || j.state !== 'failed') return false
    if (j.error?.startsWith('SENT_UNCONFIRMED')) return false
    this.attempts.delete(jobId)
    const next: JobState = j.new_ids ? 'verifying' : 'queued'
    this.db.query('UPDATE jobs SET state = ?, error = NULL, random_ids = ?, updated = ? WHERE id = ?').run(
      next,
      j.new_ids ? j.random_ids : null,
      this.now(),
      jobId,
    )
    this.setStatus(parse<number[]>(j.msg_ids, []), 'queued')
    this.poke()
    return true
  }

  /** Give up on a failed job and keep its messages in Saved. */
  dismiss(jobId: number): boolean {
    const j = this.job(jobId)
    if (!j || j.state !== 'failed') return false
    this.setJob(jobId, 'cancelled')
    this.setStatus(parse<number[]>(j.msg_ids, []), 'kept', null)
    this.hooks.onChange()
    return true
  }

  /**
   * Dry run on: verified moves wait in grace indefinitely (pending deletes pause).
   * Dry run off: everything waiting gets a fresh grace window, then leaves Saved.
   */
  setDryRun(on: boolean): void {
    this.opts.dryRun = on
    if (on) this.db.query("UPDATE jobs SET grace_until = NULL WHERE state = 'grace'").run()
    else this.db.query("UPDATE jobs SET grace_until = ? WHERE state = 'grace' AND grace_until IS NULL").run(this.now() + this.opts.graceMs)
    if (this.toast?.state === 'grace') this.toast = { ...this.toast, graceUntil: on ? null : this.now() + this.opts.graceMs }
    this.poke()
  }

  // ---------------------------------------------------------------- pacing
  /** Every write waits for the pacing interval and any cooldown Telegram asked for. */
  private async write<T>(fn: () => Promise<T>): Promise<T> {
    const wait = Math.max(this.lastWrite + this.interval, this.cooldownUntil) - this.now()
    if (wait > 0) await this.sleep(wait)
    try {
      const r = await fn()
      this.lastWrite = this.now()
      if (++this.streak >= 20) {
        this.interval = Math.max(this.opts.writeIntervalMs, Math.round(this.interval * 0.85))
        this.streak = 0
      }
      return r
    } catch (e) {
      this.lastWrite = this.now()
      if (e instanceof FloodError) this.flood(e.seconds)
      throw e
    }
  }

  private async read<T>(fn: () => Promise<T>): Promise<T> {
    const wait = Math.max(this.lastRead + (this.opts.readIntervalMs ?? 700), this.cooldownUntil) - this.now()
    if (wait > 0) await this.sleep(wait)
    try {
      return await fn()
    } catch (e) {
      if (e instanceof FloodError) this.flood(e.seconds)
      throw e
    } finally {
      this.lastRead = this.now()
    }
  }

  private flood(seconds: number): void {
    this.cooldownUntil = this.now() + seconds * 1000 + 500
    this.interval = Math.min(MAX_INTERVAL, this.interval * 2)
    this.streak = 0
    this.hooks.onChange()
  }

  // ---------------------------------------------------------------- worker
  private job(id: number): JobRow | null {
    return this.db.query('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | null
  }

  private setJob(id: number, state: JobState, extra: Partial<JobRow> = {}): void {
    const sets = ['state = ?', 'updated = ?']
    const vals: unknown[] = [state, this.now()]
    for (const [k, v] of Object.entries(extra)) {
      sets.push(`${k} = ?`)
      vals.push(v)
    }
    this.db.query(`UPDATE jobs SET ${sets.join(', ')} WHERE id = ?`).run(...(vals as never[]), id)
  }

  /**
   * A topic was deleted in Telegram: drop it, and send its unfinished moves back to undecided
   * (their copies went with the topic; Saved still has the originals). Returns how many came back.
   */
  topicGone(topicId: number): number {
    const jobs = this.db
      .query("SELECT * FROM jobs WHERE kind = 'move' AND topic_id = ? AND state IN ('queued', 'forwarding', 'verifying', 'grace', 'failed')")
      .all(topicId) as JobRow[]
    let n = 0
    this.db.transaction(() => {
      for (const j of jobs) {
        const ids = parse<number[]>(j.msg_ids, [])
        this.setJob(j.id, 'cancelled', { error: 'Topic deleted in Telegram' })
        this.setStatus(ids, 'pending', null)
        n += ids.length
      }
      this.db.query("UPDATE messages SET topic_id = NULL WHERE topic_id = ? AND status IN ('pending', 'kept', 'review')").run(topicId)
      this.db.query('DELETE FROM topics WHERE id = ?').run(topicId)
    })()
    if (n) this.hooks.onChange()
    return n
  }

  private fail(j: JobRow, error: string): void {
    this.setJob(j.id, 'failed', { error })
    this.setStatus(parse<number[]>(j.msg_ids, []), 'failed')
    if (this.toast?.actionId === j.action_id) this.toast = { ...this.toast, state: 'failed', error }
  }

  private nextJob(): JobRow | null {
    const q = (sql: string, ...args: unknown[]) => this.db.query(sql).get(...(args as never[])) as JobRow | null
    return (
      q("SELECT * FROM jobs WHERE kind = 'undo' AND state = 'queued' ORDER BY id LIMIT 1") ??
      q("SELECT * FROM jobs WHERE state = 'deleting' ORDER BY id LIMIT 1") ??
      q("SELECT * FROM jobs WHERE state = 'grace' AND grace_until IS NOT NULL AND grace_until <= ? ORDER BY grace_until LIMIT 1", this.now()) ??
      q("SELECT * FROM jobs WHERE state IN ('verifying', 'forwarding') ORDER BY id LIMIT 1") ??
      q("SELECT * FROM jobs WHERE state = 'queued' AND kind != 'undo' ORDER BY id LIMIT 1")
    )
  }

  /** Process one unit of work. Returns false when there is nothing due. */
  /**
   * Post the note of a move once every copy in it is verified: a reply to the first copy,
   * sent after the last one lands. Returns true when it did (or tried) something.
   */
  private async postDueNote(): Promise<boolean> {
    const acts = this.db
      .query("SELECT id, note, note_rid FROM actions WHERE kind = 'move' AND undone = 0 AND note IS NOT NULL AND note_id IS NULL ORDER BY id")
      .all() as { id: number; note: string; note_rid: string | null }[]
    for (const a of acts) {
      const jobs = this.db.query("SELECT * FROM jobs WHERE action_id = ? AND kind = 'move'").all(a.id) as JobRow[]
      if (jobs.some((j) => j.state === 'queued' || j.state === 'forwarding' || j.state === 'verifying')) continue
      const ok = jobs.filter((j) => j.state === 'grace' || j.state === 'deleting' || j.state === 'done')
      const copies = ok.flatMap((j) => parse<number[]>(j.new_ids, [])).sort((x, y) => x - y)
      if (!copies.length) {
        this.db.query('UPDATE actions SET note_id = 0 WHERE id = ?').run(a.id) // nothing arrived to annotate
        continue
      }
      // Journal the random id first: a resend after a crash is deduplicated by Telegram.
      let rid = a.note_rid
      if (!rid) {
        rid = BigInt.asIntN(64, BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString('hex'))).toString()
        this.db.query('UPDATE actions SET note_rid = ? WHERE id = ?').run(rid, a.id)
      }
      const range = ok.length > 1 ? { from: copies[0]!, till: copies[copies.length - 1]! } : null
      try {
        const id = await this.write(() => this.gw.postNote(ok[0]!.topic_id ?? 1, copies[0]!, a.note, range, rid))
        this.db.query('UPDATE actions SET note_id = ? WHERE id = ?').run(id, a.id)
      } catch (e) {
        if (e instanceof FloodError) return true
        this.db.query('UPDATE actions SET note_id = -1 WHERE id = ?').run(a.id) // give up on the note, never on the move
      }
      return true
    }
    return false
  }

  async step(): Promise<boolean> {
    if (this.now() < this.cooldownUntil) return false
    if (await this.postDueNote()) return true
    const j = this.nextJob()
    if (!j) return false
    try {
      if (j.kind === 'undo') await this.doUndo(j)
      else if (j.state === 'queued' && j.kind === 'delete') this.startGrace(j)
      else if (j.state === 'queued' || j.state === 'forwarding') await this.doForward(j)
      else if (j.state === 'verifying') await this.doVerify(j)
      else if (j.state === 'grace' || j.state === 'deleting') await this.doDelete(j)
    } catch (e) {
      if (e instanceof FloodError) return true // state untouched; retried after the cooldown
      const n = (this.attempts.get(j.id) ?? 0) + 1
      this.attempts.set(j.id, n)
      const permanent = e instanceof TgError && e.permanent
      if (permanent || n >= MAX_ATTEMPTS) {
        if (e instanceof TgError && e.code === 'MESSAGE_ID_INVALID' && j.state !== 'verifying') {
          this.setJob(j.id, 'failed', { error: 'Gone from Saved (deleted elsewhere)' })
          this.setStatus(parse<number[]>(j.msg_ids, []), 'external')
        } else this.fail(this.job(j.id) ?? j, e instanceof TgError ? e.code : String(e))
      }
    } finally {
      this.hooks.onChange()
    }
    return true
  }

  private async doForward(j: JobRow): Promise<void> {
    const ids = parse<number[]>(j.msg_ids, [])
    let randomIds = parse<string[] | null>(j.random_ids, null)
    if (!randomIds) {
      // Journal the random ids BEFORE sending: a resend after a crash reuses them and Telegram dedupes.
      randomIds = ids.map(() => BigInt.asIntN(64, BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString('hex'))).toString())
      this.setJob(j.id, 'forwarding', { random_ids: JSON.stringify(randomIds) })
    } else if (j.state !== 'forwarding') {
      this.setJob(j.id, 'forwarding')
    }
    this.setStatus(ids, 'moving')
    if (this.toast?.actionId === j.action_id) this.toast = { ...this.toast, state: 'moving' }
    let map: Record<string, number>
    try {
      map = await this.write(() => this.gw.forwardToTopic(ids, j.topic_id ?? 1, randomIds, !!j.drop_author))
    } catch (e) {
      if (e instanceof TgError && e.code === 'RANDOM_ID_DUPLICATE') {
        this.fail(j, 'SENT_UNCONFIRMED: copy was sent before a restart but its id is unknown. Check the topic; Saved was not touched.')
        return
      }
      if (e instanceof FloodError) this.setJob(j.id, 'queued')
      throw e
    }
    const newIds = randomIds.map((r) => map[r])
    if (newIds.some((x) => x === undefined)) {
      this.fail(j, 'SENT_UNCONFIRMED: Telegram did not return the new message ids. Check the topic; Saved was not touched.')
      return
    }
    this.setJob(j.id, 'verifying', { new_ids: JSON.stringify(newIds) })
  }

  private async doVerify(j: JobRow): Promise<void> {
    const ids = parse<number[]>(j.msg_ids, [])
    const newIds = parse<number[]>(j.new_ids, [])
    const originals = this.db
      .query(`SELECT id, fingerprint, fwd_from_key FROM messages WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`)
      .all(...ids) as Pick<MessageRow, 'id' | 'fingerprint' | 'fwd_from_key'>[]
    const snaps = await this.read(() => this.gw.getGroupMessages(newIds))
    const checks = {
      ids: newIds.length === ids.length && originals.length === ids.length,
      exists: snaps.every((s) => s !== null),
      topic: snaps.every((s) => s?.topicId === (j.topic_id ?? 1)),
      content: snaps.every((s, i) => sameContent(s?.fingerprint, originals[i]?.fingerprint)),
      // Sent without the sender's name: the copy must carry no "Forwarded from" at all.
      author: j.drop_author ? snaps.every((s) => !s?.fwdKey) : snaps.every((s, i) => !originals[i]?.fwd_from_key || s?.fwdKey === originals[i]?.fwd_from_key),
    }
    this.setJob(j.id, 'verifying', { checks: JSON.stringify(checks) })
    if (!checks.exists) throw new TgError('COPY_NOT_FOUND', false) // retried, then failed
    const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k)
    if (failed.length) {
      this.fail(j, `Copy differs from the original (${failed.join(', ')}). Saved was not touched.`)
      return
    }
    if (j.kind === 'move' && this.bookmarked(ids) && newIds[0]) await this.pin(newIds[0])
    this.startGrace(j)
  }

  /** Pin a bookmarked copy. A failed pin never blocks or fails the move. */
  async pin(groupId: number): Promise<void> {
    try {
      await this.write(() => this.gw.pinInGroup(groupId))
    } catch (e) {
      if (e instanceof FloodError) throw e // wait it out, then verify and pin again
    }
  }

  private startGrace(j: JobRow): void {
    const until = this.opts.dryRun ? null : this.now() + this.opts.graceMs
    this.setJob(j.id, 'grace', { grace_until: until })
    this.setStatus(parse<number[]>(j.msg_ids, []), 'grace')
    if (this.toast?.actionId === j.action_id) this.toast = { ...this.toast, state: 'grace', graceUntil: until }
  }

  /** The "Keeps bin" topic, created the first time it's needed (and again if it was deleted). */
  private async binTopic(): Promise<number> {
    const kv = this.db.query("SELECT value FROM kv WHERE key = 'bin_topic'").get() as { value: string } | null
    const known = kv && this.db.query('SELECT id FROM topics WHERE id = ?').get(Number(kv.value))
    if (known) return Number(kv!.value)
    const id = await this.write(() => this.gw.createTopic('Keeps bin', 0xfb6f5f))
    this.db.query('INSERT OR REPLACE INTO topics (id, title, icon_color, closed) VALUES (?, ?, ?, 0)').run(id, 'Keeps bin', 0xfb6f5f)
    this.db.query("INSERT INTO kv (key, value) VALUES ('bin_topic', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(id))
    await this.hooks
      .describeTopic?.(id, BIN_DESCRIPTION)
      .catch(() => {}) // a missing description never blocks the safety copy
    return id
  }

  /**
   * A delete that undo couldn't reverse (your own note, or no original chat to re-forward from)
   * first gets a safety copy in the Keeps bin, checked like a move. Returns false when it isn't needed.
   */
  private async ensureBinCopy(j: JobRow): Promise<boolean> {
    if (j.kind !== 'delete' || j.new_ids) return false
    const ids = parse<number[]>(j.msg_ids, [])
    const rows = this.db.query(`SELECT id, fingerprint, origin_peer, origin_msg FROM messages WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids) as Pick<MessageRow, 'id' | 'fingerprint' | 'origin_peer' | 'origin_msg'>[]
    if (rows.length && rows.every((r) => r.origin_peer && r.origin_msg)) return false
    const topic = await this.binTopic()
    let randomIds = parse<string[] | null>(j.random_ids, null)
    if (!randomIds) {
      randomIds = ids.map(() => BigInt.asIntN(64, BigInt('0x' + Buffer.from(crypto.getRandomValues(new Uint8Array(8))).toString('hex'))).toString())
      this.setJob(j.id, j.state, { random_ids: JSON.stringify(randomIds) })
    }
    const map = await this.write(() => this.gw.forwardToTopic(ids, topic, randomIds!, false))
    const copies = randomIds.map((r) => map[r]).filter((n): n is number => typeof n === 'number')
    const snaps = copies.length === ids.length ? await this.read(() => this.gw.getGroupMessages(copies)) : []
    const ok = snaps.length === ids.length && snaps.every((s, i) => s && s.topicId === topic && sameContent(s.fingerprint, rows[i]?.fingerprint))
    if (!ok) {
      if (copies.length) await this.write(() => this.gw.deleteFromGroup(copies)).catch(() => {})
      this.fail(j, 'Could not make a checked safety copy in the Keeps bin. Saved was not touched.')
      return true
    }
    this.setJob(j.id, j.state, { new_ids: JSON.stringify(copies), topic_id: topic })
    return true
  }

  private async doDelete(j: JobRow): Promise<void> {
    // Undo must always be able to bring it back: make the bin copy first if needed, then delete next step.
    if (j.state !== 'deleting' && (await this.ensureBinCopy(j))) return
    const ids = parse<number[]>(j.msg_ids, [])
    // Last look before the only irreversible step: every copy must still be in its topic.
    // (Someone may have deleted the copy, or the whole topic, during the grace window.)
    if (j.kind === 'move' && j.state !== 'deleting') {
      const newIds = parse<number[]>(j.new_ids, [])
      const snaps = await this.read(() => this.gw.getGroupMessages(newIds))
      if (!newIds.length || snaps.some((s) => s === null || s.topicId !== (j.topic_id ?? 1))) {
        this.fail(j, 'The copy is no longer in its topic (deleted in Telegram?). Saved was not touched.')
        return
      }
    }
    if (j.state !== 'deleting') this.setJob(j.id, 'deleting')
    await this.write(() => this.gw.deleteFromSaved(ids))
    const left = await this.read(() => this.gw.getSavedMessages(ids))
    if (left.some((s) => s !== null)) throw new TgError('DELETE_NOT_CONFIRMED', false)
    this.setJob(j.id, 'done')
    this.setStatus(ids, j.kind === 'move' ? 'done' : 'deleted')
    if (this.toast?.actionId === j.action_id) this.toast = { ...this.toast, state: 'done', graceUntil: null }
  }

  private async doUndo(u: JobRow): Promise<void> {
    const ref = u.ref_job ? this.job(u.ref_job) : null
    if (!ref) {
      this.setJob(u.id, 'done')
      return
    }
    if (ref.state === 'forwarding') {
      // The send is in flight; let it settle into a known state first.
      await this.doForward(ref)
      return
    }
    const ids = parse<number[]>(ref.msg_ids, [])
    const copies = parse<number[]>(ref.new_ids, [])
    const savedTouched = ref.state === 'done' || ref.state === 'deleting'
    if (!savedTouched) {
      if (copies.length) await this.write(() => this.gw.deleteFromGroup(copies))
      this.setJob(ref.id, 'undone')
      this.setJob(u.id, 'done')
      this.setStatus(ids, 'pending', null)
      this.undoFinished(u)
      return
    }
    // Saved copy is gone: bring the message back, origin first.
    const rows = this.db
      .query(`SELECT id, origin_peer, origin_msg FROM messages WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`)
      .all(...ids) as Pick<MessageRow, 'id' | 'origin_peer' | 'origin_msg'>[]
    let restored: number[] = []
    let fromOrigin = rows.length > 0 && rows.every((r) => r.origin_peer && r.origin_msg)
    if (fromOrigin) {
      for (const r of rows) {
        const got = await this.write(() => this.gw.restoreFromOrigin(r.origin_peer!, r.origin_msg!))
        if (!got) {
          fromOrigin = false
          break
        }
        restored.push(...got)
      }
    }
    if (!fromOrigin) {
      if (restored.length) await this.write(() => this.gw.deleteFromSaved(restored)) // no half-restored albums
      restored = []
      if (!copies.length) {
        this.setJob(u.id, 'failed', { error: 'Cannot restore: the original chat is unavailable and no copy exists.' })
        return
      }
      restored = await this.write(() => this.gw.restoreFromGroup(copies))
    }
    if (copies.length) await this.write(() => this.gw.deleteFromGroup(copies))
    await this.hooks.ingest(restored)
    this.setStatus(ids, 'restored')
    this.setJob(ref.id, 'undone')
    this.setJob(u.id, 'done', { new_ids: JSON.stringify(restored), error: fromOrigin ? null : 'Restored from the group copy: original chat grouping and date are lost.' })
    this.undoFinished(u)
  }

  /** The undo toast says "Undone" only when every job of that action has been reversed. */
  private undoFinished(u: JobRow): void {
    const left = this.db.query("SELECT COUNT(*) AS n FROM jobs WHERE action_id = ? AND kind = 'undo' AND state = 'queued'").get(u.action_id) as { n: number }
    if (left.n === 0 && this.toast?.kind === 'undo' && this.toast.actionId === u.action_id) this.toast = { ...this.toast, state: 'undone' }
  }

  // ---------------------------------------------------------------- loop
  poke(): void {
    this.hooks.onChange()
    this.wakeFn?.()
  }

  stop(): void {
    this.stopped = true
    this.wakeFn?.()
  }

  async run(): Promise<void> {
    while (!this.stopped) {
      const did = await this.step().catch(() => false)
      if (did) continue
      const nextGrace = this.db
        .query("SELECT MIN(grace_until) AS t FROM jobs WHERE state = 'grace' AND grace_until IS NOT NULL")
        .get() as { t: number | null }
      const due = Math.min(
        nextGrace.t ?? Infinity,
        this.cooldownUntil > this.now() ? this.cooldownUntil : Infinity,
        this.now() + 5000,
      )
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, Math.max(50, due - this.now()))
        this.wakeFn = () => {
          clearTimeout(t)
          resolve()
        }
      })
      this.wakeFn = null
    }
  }

  // ---------------------------------------------------------------- status
  summary() {
    const counts = Object.fromEntries(
      (this.db.query('SELECT status, COUNT(*) AS n FROM messages GROUP BY status').all() as { status: string; n: number }[]).map(
        (r) => [r.status, r.n],
      ),
    ) as Record<string, number>
    const jobs = Object.fromEntries(
      (this.db.query("SELECT state, COUNT(*) AS n FROM jobs WHERE kind != 'undo' GROUP BY state").all() as { state: string; n: number }[]).map(
        (r) => [r.state, r.n],
      ),
    ) as Record<string, number>
    const undoing = (this.db.query("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'undo' AND state = 'queued'").get() as { n: number }).n
    const queued = (jobs.queued ?? 0) + (jobs.forwarding ?? 0) + (jobs.verifying ?? 0) + undoing
    const grace = jobs.grace ?? 0
    const etaMs = (queued * 2 + grace) * this.interval + Math.max(0, this.cooldownUntil - this.now())
    return {
      counts,
      queued,
      grace,
      failed: jobs.failed ?? 0,
      cooldownSeconds: Math.max(0, Math.ceil((this.cooldownUntil - this.now()) / 1000)),
      intervalMs: this.interval,
      etaSeconds: Math.ceil(etaMs / 1000),
      dryRun: this.opts.dryRun,
      dropAuthor: this.dropAuthor(),
      graceSeconds: Math.round(this.opts.graceMs / 1000),
      waiting: (this.db.query("SELECT COUNT(*) AS n FROM jobs WHERE state = 'grace' AND grace_until IS NULL").get() as { n: number }).n,
      toast: this.toast,
    }
  }

  attention() {
    return this.db
      .query("SELECT id, kind, msg_ids, topic_id, error, checks, updated FROM jobs WHERE state = 'failed' ORDER BY updated DESC")
      .all() as Pick<JobRow, 'id' | 'kind' | 'msg_ids' | 'topic_id' | 'error' | 'checks' | 'updated'>[]
  }
}
