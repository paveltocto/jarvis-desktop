/**
 * Watches the screen while the user wants it to. The timer is in Rust
 * (`services/guardian.rs`); this decides what to do at each tick. It is off
 * every time the app starts.
 */
import type { CaptureOptions, GuardianApi, GuardianStatus, ScreenShot } from "../tools/types";

export const DEFAULT_INTERVAL_SECONDS = 120;
/** After this many failures in a row it turns itself off and says so. */
export const MAX_FAILURES = 3;
const NOTHING = "NOTHING";

const QUESTION = `You are watching the user's screen for problems. Report only something that clearly needs their attention now: an error or crash dialog, a failed build or command, a security warning, or a battery or disk warning. Answer in one short sentence. If there is nothing like that, answer exactly ${NOTHING}.`;

export interface GuardianDeps {
  capture(options: CaptureOptions): Promise<ScreenShot>;
  describe(jpegBase64: string, question: string): Promise<string>;
  /** Starts or stops the Rust timer; resolves with the interval in use. */
  setTimer(seconds: number | null): Promise<number | null>;
  /** Shows or hides the sign that the screen is being watched. */
  changed(status: GuardianStatus): void;
  report(finding: string): void;
  stopped(reason: string): void;
}

export class Guardian implements GuardianApi {
  #interval: number | null = null;
  #lastFinding: string | null = null;
  #failures = 0;
  #busy = false;

  constructor(private readonly deps: GuardianDeps) {}

  status(): GuardianStatus {
    return { intervalSeconds: this.#interval, lastFinding: this.#lastFinding };
  }

  async enable(seconds: number): Promise<number> {
    const active = await this.deps.setTimer(seconds);
    if (active === null) throw new Error("The screen watching timer did not start.");
    this.#interval = active;
    this.#failures = 0;
    this.#lastFinding = null;
    this.deps.changed(this.status());
    return active;
  }

  async disable(): Promise<void> {
    await this.deps.setTimer(null);
    this.#interval = null;
    this.deps.changed(this.status());
  }

  async setInterval(seconds: number): Promise<number> {
    if (this.#interval === null) {
      throw new Error("Screen watching is off. Use enable, which asks the user.");
    }
    return this.enable(seconds);
  }

  async checkNow(): Promise<string | null> {
    const shot = await this.deps.capture({ monitor: 0, hideSelf: false, maxWidth: 1600 });
    const answer = await this.deps.describe(shot.jpegBase64, QUESTION);
    return answer.replace(/[.\s]+$/, "").toUpperCase() === NOTHING ? null : answer;
  }

  /** A tick of the timer. A new finding is reported once. */
  async tick(): Promise<void> {
    if (this.#interval === null || this.#busy) return;
    this.#busy = true;
    try {
      const finding = await this.checkNow();
      this.#failures = 0;
      // It may have been turned off while looking.
      if (this.#interval === null) return;
      if (finding && finding !== this.#lastFinding) this.deps.report(finding);
      this.#lastFinding = finding;
    } catch (error) {
      if (++this.#failures >= MAX_FAILURES) {
        await this.disable();
        this.deps.stopped(error instanceof Error ? error.message : String(error));
      }
    } finally {
      this.#busy = false;
    }
  }
}
