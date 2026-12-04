import type { Snapshot } from './parse.ts'

/** Telegram asked us to wait (FLOOD_WAIT / SLOWMODE_WAIT). */
export class FloodError extends Error {
  constructor(public seconds: number) {
    super(`Telegram asked to wait ${seconds}s`)
  }
}

/** Any other Telegram error. `permanent` errors are not retried. */
export class TgError extends Error {
  constructor(
    public code: string,
    public permanent: boolean,
  ) {
    super(code)
  }
}

/**
 * Every write the pipeline makes goes through this interface, one message or album per call.
 * The real implementation wraps mtcute; tests use an in-memory fake.
 */
export interface Gateway {
  /** Forward Saved messages to a topic. Returns randomId -> new message id. */
  forwardToTopic(savedIds: number[], topicId: number, randomIds: string[], dropAuthor?: boolean): Promise<Record<string, number>>
  getGroupMessages(ids: number[]): Promise<(Snapshot | null)[]>
  getSavedMessages(ids: number[]): Promise<(Snapshot | null)[]>
  deleteFromSaved(ids: number[]): Promise<void>
  deleteFromGroup(ids: number[]): Promise<void>
  /** Re-forward the original from its source chat into Saved. Null when the source is unreachable. */
  restoreFromOrigin(originPeer: string, originMsg: number): Promise<number[] | null>
  /** Forward copies from the group back into Saved. */
  restoreFromGroup(groupIds: number[]): Promise<number[]>
  /** Create a forum topic in the group. Returns its id. Used for the Keeps bin. */
  createTopic(title: string, iconColor: number): Promise<number>
  /** Pin a copy in the group (silently). Used for bookmarked messages. */
  pinInGroup(groupId: number): Promise<void>
  /**
   * Reply to a moved copy with the user's note. For a batch, `range` links its first and last copy
   * under a "Note for: From | Till" title. Returns the note's message id.
   */
  postNote(topicId: number, replyTo: number, note: string, range: { from: number; till: number } | null, randomId: string): Promise<number>
}
