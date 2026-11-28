import { describe, expect, it, vi } from "vitest";
import { Camera, type CameraDeps } from "./camera";

function setup() {
  const stopTrack = vi.fn();
  const stopWatching = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
  const deps: CameraDeps = {
    open: vi.fn(async () => stream),
    video: { play: async () => undefined, srcObject: null } as unknown as HTMLVideoElement,
    watch: vi.fn(async () => stopWatching),
    changed: vi.fn(),
    gesture: vi.fn(),
    error: vi.fn(),
  };
  return { deps, stopTrack, stopWatching, camera: new Camera(deps) };
}

describe("Camera", () => {
  it("starts off and rejects pictures while off", async () => {
    const { camera } = setup();
    expect(camera.status()).toEqual({ on: false, gestures: false });
    await expect(camera.frame()).rejects.toThrow("off");
  });

  it("opens one stream even when started twice", async () => {
    const { camera, deps } = setup();
    await Promise.all([camera.start({ gestures: false }), camera.start({ gestures: true })]);
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(camera.status()).toEqual({ on: true, gestures: true });
  });

  it("releases the camera and the recognizer", async () => {
    const { camera, stopTrack, stopWatching } = setup();
    await camera.start({ gestures: true });
    await camera.stop();
    expect(stopTrack).toHaveBeenCalled();
    expect(stopWatching).toHaveBeenCalled();
    expect(camera.status()).toEqual({ on: false, gestures: false });
  });

  it("stays off when stopped while still starting", async () => {
    const { camera, stopTrack, deps } = setup();
    let open: (() => void) | undefined;
    const stream = await deps.open();
    deps.open = () => new Promise((resolve) => (open = () => resolve(stream)));
    const starting = camera.start({ gestures: true });
    await vi.waitFor(() => expect(open).toBeDefined());
    await camera.stop();
    open?.();
    await starting;
    expect(stopTrack).toHaveBeenCalled();
    expect(camera.status()).toEqual({ on: false, gestures: false });
  });
});
