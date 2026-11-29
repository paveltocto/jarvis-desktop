/** Hand gestures from the camera with MediaPipe, all on this computer. */
import type { GestureRecognizer } from "@mediapipe/tasks-vision";
import { type GestureAction, GestureHold } from "./gesture-hold";

const WASM_PATH = "/vendor/mediapipe";
const MODEL_PATH = "/models/gesture_recognizer.task";
/** About eight looks a second: enough for held gestures, light on the processor. */
const FRAME_MS = 120;

export async function createRecognizer(): Promise<GestureRecognizer> {
  const { FilesetResolver, GestureRecognizer } = await import("@mediapipe/tasks-vision");
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  return GestureRecognizer.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH },
    runningMode: "VIDEO",
    numHands: 1,
  });
}

/**
 * Watches the video until the returned function is called. macOS slows this
 * down while the window is hidden, so gestures need the window on screen.
 */
export async function watchGestures(
  video: HTMLVideoElement,
  onGesture: (action: GestureAction) => void,
  onError: (message: string) => void,
): Promise<() => void> {
  const recognizer = await createRecognizer();
  const hold = new GestureHold();
  const timer = setInterval(() => {
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    try {
      const now = performance.now();
      const best = recognizer.recognizeForVideo(video, now).gestures[0]?.[0];
      const action = hold.feed(best?.categoryName ?? null, best?.score ?? 0, now);
      if (action) onGesture(action);
    } catch (error) {
      stop();
      onError(error instanceof Error ? error.message : String(error));
    }
  }, FRAME_MS);
  const stop = () => {
    clearInterval(timer);
    recognizer.close();
  };
  return stop;
}
