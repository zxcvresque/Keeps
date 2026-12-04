import { Database } from 'bun:sqlite'

export type MsgStatus =
  | 'pending' // waiting for a decision
  | 'review' // bookmarked but sent to delete: held for a second look
  | 'queued' // decided, waiting for its turn
  | 'moving' // forward/verify in progress
  | 'grace' // copy verified (or delete decided), waiting before Saved is touched
  | 'done' // moved and deleted from Saved, both verified
  | 'kept' // stays in Saved
  | 'deleted' // deleted from Saved by the user's Delete action
  | 'failed' // needs attention, Saved untouched
  | 'external' // vanished from Saved outside this app
  | 'restored' // old row of a message that undo brought back under a new id

export interface MessageRow {
  id: number
  saved_peer: string
  date: number
  grouped_id: string | null
  reply_to?: number | null
  text: string
  entities: string
  kind: string
  file_name: string | null
  mime: string | null
  size: number | null
  duration: number | null
  width: number | null
  height: number | null
  link_url: string | null
  link_title: string | null
  link_site: string | null
  fwd_author: string | null
  fwd_from_key: string | null
  origin_peer: string | null
  origin_msg: number | null
  stripped: Uint8Array | null
  media: string | null
  media_key: string | null
  fingerprint: string
  status: MsgStatus
  topic_id: number | null
}

export type JobKind = 'move' | 'delete' | 'undo'
export type JobState =
  | 'queued'
  | 'forwarding'
  | 'verifying'
  | 'grace'
  | 'deleting'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'undone'

export interface JobRow {
  id: number
  action_id: number
  kind: JobKind
  msg_ids: string // JSON number[] (Saved ids, one message or one album)
  topic_id: number | null
  state: JobState
  drop_author?: number
  random_ids: string | null // JSON string[]
  new_ids: string | null // JSON number[] (copies in the group)
  checks: string | null // JSON object of check name -> boolean
  error: string | null
  grace_until: number | null
  ref_job: number | null // for undo jobs
  created: number
  updated: number
}

export function openDb(path: string): Database {
  const db = new Database(path, { create: true })
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;')
  db.exec(`
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS dialogs (
      peer TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL,
      stripped BLOB, top_message INTEGER, pinned INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, saved_peer TEXT NOT NULL, date INTEGER NOT NULL,
      grouped_id TEXT, text TEXT NOT NULL DEFAULT '', entities TEXT NOT NULL DEFAULT '[]',
      kind TEXT NOT NULL, file_name TEXT, mime TEXT, size INTEGER, duration INTEGER,
      width INTEGER, height INTEGER, link_url TEXT, link_title TEXT, link_site TEXT,
      fwd_author TEXT, fwd_from_key TEXT, origin_peer TEXT, origin_msg INTEGER,
      stripped BLOB, media TEXT, media_key TEXT, fingerprint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', topic_id INTEGER, rev INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS messages_rev ON messages(rev);
    CREATE TRIGGER IF NOT EXISTS messages_rev_bump AFTER UPDATE OF status, topic_id ON messages
    BEGIN
      UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
      UPDATE messages SET rev = (SELECT CAST(value AS INTEGER) FROM kv WHERE key = 'rev') WHERE id = NEW.id;
    END;
    CREATE INDEX IF NOT EXISTS messages_peer ON messages(saved_peer);
    CREATE INDEX IF NOT EXISTS messages_status ON messages(status);
    CREATE INDEX IF NOT EXISTS messages_group ON messages(grouped_id);
    CREATE INDEX IF NOT EXISTS messages_media_key ON messages(media_key);
    CREATE INDEX IF NOT EXISTS messages_name_size ON messages(file_name, size);
    CREATE TABLE IF NOT EXISTS topics (
      id INTEGER PRIMARY KEY, title TEXT NOT NULL, icon_color INTEGER NOT NULL DEFAULT 7322096,
      closed INTEGER NOT NULL DEFAULT 0, last_used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, action_id INTEGER NOT NULL,
      kind TEXT NOT NULL, msg_ids TEXT NOT NULL, topic_id INTEGER, state TEXT NOT NULL,
      random_ids TEXT, new_ids TEXT, checks TEXT, error TEXT, grace_until INTEGER,
      ref_job INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state);
    CREATE INDEX IF NOT EXISTS jobs_action ON jobs(action_id);
    CREATE TABLE IF NOT EXISTS actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, label TEXT NOT NULL,
      msg_ids TEXT NOT NULL, created INTEGER NOT NULL, undone INTEGER NOT NULL DEFAULT 0
    );
  `)
  for (const col of ['description TEXT', 'note_id INTEGER', 'icon_emoji TEXT']) {
    try {
      db.exec(`ALTER TABLE topics ADD COLUMN ${col}`)
    } catch {} // already there
  }
  // What a chat's profile photo needs to be downloaded directly: its access key and photo id.
  for (const col of ['access_hash TEXT', 'photo_id TEXT']) {
    try {
      db.exec(`ALTER TABLE dialogs ADD COLUMN ${col}`)
    } catch {} // already there
  }
  // The message this one replies to (a reply means the two belong together).
  try {
    db.exec('ALTER TABLE messages ADD COLUMN reply_to INTEGER')
  } catch {} // already there
  for (const col of ['note TEXT', 'note_id INTEGER', 'note_rid TEXT']) {
    try {
      db.exec(`ALTER TABLE actions ADD COLUMN ${col}`)
    } catch {} // already there
  }
  for (const col of ['bookmarked INTEGER NOT NULL DEFAULT 0']) {
    try {
      db.exec(`ALTER TABLE messages ADD COLUMN ${col}`)
    } catch {} // already there
  }
  db.exec("INSERT OR IGNORE INTO kv (key, value) VALUES ('rev', '0')")
  return db
}

export function kvGet(db: Database, key: string): string | null {
  const row = db.query('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | null
  return row ? row.value : null
}

export function kvSet(db: Database, key: string, value: string): void {
  db.query('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
    key,
    value,
  )
}
