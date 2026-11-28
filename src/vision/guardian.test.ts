import { describe, expect, it, vi } from "vitest";
import { Guardian, type GuardianDeps, MAX_FAILURES } from "./guardian";

const shot = {
  jpegBase64: "x",
  imageWidth: 1,
  imageHeight: 1,
  x: 0,
  y: 0,
  width: 1,
  height: 1,
};

function setup(overrides: Partial<GuardianDeps> = {}) {
  const deps = {
    capture: vi.fn(async () => shot),
    describe: vi.fn(async () => "NOTHING"),
    setTimer: vi.fn(async (seconds: number | null) => seconds),
    changed: vi.fn(),
    report: vi.fn(),
    stopped: vi.fn(),
    ...overrides,
  };
  return { deps, guardian: new Guardian(deps) };
}

describe("Guardian", () => {
  it("does not look at the screen until it is enabled", async () => {
    const { deps, guardian } = setup();
    await guardian.tick();
    expect(deps.capture).not.toHaveBeenCalled();
    await expect(guardian.setInterval(60)).rejects.toThrow("off");
  });

  it("stays quiet when there is nothing to report", async () => {
    const { deps, guardian } = setup({ describe: async () => "Nothing." });
    await guardian.enable(60);
    await guardian.tick();
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("reports the same finding once", async () => {
    const { deps, guardian } = setup({ describe: async () => "The build failed." });
    await guardian.enable(60);
    await guardian.tick();
    await guardian.tick();
    expect(deps.report).toHaveBeenCalledTimes(1);
  });

  it("drops a finding that arrives after it was turned off", async () => {
    const describePicture = vi.fn<GuardianDeps["describe"]>();
    const { deps, guardian } = setup({ describe: describePicture });
    describePicture.mockImplementation(async () => {
      await guardian.disable();
      return "An error.";
    });
    await guardian.enable(60);
    await guardian.tick();
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("turns itself off after repeated failures", async () => {
    const { deps, guardian } = setup({
      capture: async () => {
        throw new Error("no permission");
      },
    });
    await guardian.enable(60);
    for (let i = 0; i < MAX_FAILURES; i++) await guardian.tick();
    expect(guardian.status().intervalSeconds).toBeNull();
    expect(deps.setTimer).toHaveBeenLastCalledWith(null);
    expect(deps.stopped).toHaveBeenCalledWith("no permission");
  });
});
