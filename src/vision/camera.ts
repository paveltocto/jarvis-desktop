/**
 * The camera. It is on only after the user turned it on, and the window shows
 * its picture for as long as it is.
 */
import type { CameraApi } from "../tools/types";
import type { GestureAction } from "./gesture-hold";

const FRAME_WIDTH = 1_280;
const JPEG_QUALITY = 0.85;

export interface CameraDeps {
  open(): Promise<MediaStream>;
  /** The preview element. */
  video: HTMLVideoElement;
  watch(
    video: HTMLVideoElement,
    onGesture: (action: GestureAction) => void,
    onError: (message: string) => void,
  ): Promise<() => void>;
  changed(status: { on: boolean; gestures: boolean }): void;
  gesture(action: GestureAction): void;
  error(message: string): void;
}

export class Camera implements CameraApi {
  #stream: MediaStream | null = null;
  #stopWatching: (() => void) | null = null;
  /** Changes on every stop, so a slow start cannot turn things back on. */
  #generation = 0;
  /** Starts run one at a time, so two cannot open two streams. */
  #queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: CameraDeps) {}

  status(): { on: boolean; gestures: boolean } {
    return { on: this.#stream !== null, gestures: this.#stopWatching !== null };
  }

  start(options: { gestures: boolean }): Promise<void> {
    const generation = this.#generation;
    const next = this.#queue.then(() => this.#start(options.gestures, generation));
    this.#queue = next.catch(() => undefined);
    return next;
  }

  async #start(gestures: boolean, generation: number): Promise<void> {
    if (generation !== this.#generation) return;
    if (!this.#stream) {
      const stream = await this.deps.open();
      if (generation !== this.#generation) return release(stream);
      this.deps.video.srcObject = stream;
      this.#stream = stream;
      try {
        await this.deps.video.play();
      } catch (error) {
        await this.stop();
        throw error;
      }
      this.deps.changed(this.status());
    }
    if (gestures && !this.#stopWatching) {
      const stop = await this.deps.watch(
        this.deps.video,
        (action) => this.deps.gesture(action),
        (message) => {
          this.#stopWatching = null;
          this.deps.changed(this.status());
          this.deps.error(`Gestures stopped: ${message}`);
        },
      );
      if (generation !== this.#generation) return stop();
      this.#stopWatching = stop;
      this.deps.changed(this.status());
    }
  }

  stopGestures(): void {
    this.#stopWatching?.();
    this.#stopWatching = null;
    this.deps.changed(this.status());
  }

  async stop(): Promise<void> {
    this.#generation++;
    this.#stopWatching?.();
    this.#stopWatching = null;
    if (this.#stream) release(this.#stream);
    this.#stream = null;
    this.deps.video.srcObject = null;
    this.deps.changed(this.status());
  }

  async frame(): Promise<string> {
    const { video } = this.deps;
    if (!this.#stream || !video.videoWidth) {
      throw new Error("The camera is off or has no picture yet.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(FRAME_WIDTH, video.videoWidth);
    canvas.height = Math.round((video.videoHeight * canvas.width) / video.videoWidth);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The camera picture could not be read.");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    return url.slice(url.indexOf(",") + 1);
  }
}

function release(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}
