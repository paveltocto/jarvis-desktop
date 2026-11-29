/**
 * Turns the per-frame guesses of the recognizer into deliberate gestures: one
 * must be held for a moment, fires once, and has to be released before it can
 * fire again.
 */
export const HOLD_MS = 700;
export const COOLDOWN_MS = 1_500;
export const MIN_SCORE = 0.7;

/**
 * What each gesture does. Gestures are easy to make by accident, so none of
 * them confirms anything or turns the microphone on by itself while muted.
 */
export const GESTURES = {
  Victory: "start_conversation",
  Open_Palm: "end_conversation",
  Closed_Fist: "mute",
} as const;

export type GestureAction = (typeof GESTURES)[keyof typeof GESTURES];

export class GestureHold {
  #current: string | null = null;
  #since = 0;
  #fired = false;
  #lastFiredAt = -Infinity;

  /** Feed one frame. Resolves to an action only at the moment it should happen. */
  feed(name: string | null, score: number, nowMs: number): GestureAction | null {
    const seen = name !== null && score >= MIN_SCORE && name in GESTURES ? name : null;
    if (seen !== this.#current) {
      this.#current = seen;
      this.#since = nowMs;
      this.#fired = false;
    }
    if (!seen || this.#fired || nowMs - this.#since < HOLD_MS) return null;
    if (nowMs - this.#lastFiredAt < COOLDOWN_MS) return null;
    this.#fired = true;
    this.#lastFiredAt = nowMs;
    return GESTURES[seen as keyof typeof GESTURES];
  }
}
