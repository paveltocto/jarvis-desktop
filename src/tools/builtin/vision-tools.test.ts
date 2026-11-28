import { describe, expect, it, vi } from "vitest";
import { testContext } from "../testing/context";
import type { Approval, InputRequest, TextLine, ToolContext, VisionApi } from "../types";
import { cameraBus } from "./camera-bus";
import { screenVision } from "./screen-vision";
import { visionGuardian } from "./vision-guardian";
import { visualClick } from "./visual-click";

const shot = {
  jpegBase64: "picture",
  imageWidth: 2000,
  imageHeight: 1000,
  x: 0,
  y: 0,
  width: 1000,
  height: 500,
};

const vision = (overrides: Partial<VisionApi> = {}): VisionApi => ({
  ...testContext().vision,
  capture: async () => shot,
  ...overrides,
});

const word = (text: string, x0: number) => ({ text, x0, y0: 100, x1: x0 + 100, y1: 140 });

function clicking(lines: TextLine[]) {
  const input = vi.fn(async (request: InputRequest) => `Did ${request.type}.`);
  const ctx = testContext({
    vision: vision({ readText: async () => lines }),
    computer: { ...testContext().computer, input },
  });
  return { ctx, input };
}

describe("screen_vision", () => {
  it("asks the model about the picture", async () => {
    const describePicture = vi.fn(async () => "A terminal.");
    const ctx = testContext({ vision: vision({ describe: describePicture }) });
    const result = await screenVision.execute({ question: "What app?" }, ctx);
    expect(result).toEqual({ ok: true, output: "A terminal." });
    expect(describePicture).toHaveBeenCalledWith("picture", "What app?");
  });

  it("fails when the screen cannot be captured", async () => {
    const ctx = testContext({
      vision: vision({ capture: () => Promise.reject("no permission") }),
    });
    expect(await screenVision.execute({}, ctx)).toMatchObject({ ok: false });
  });
});

describe("visual_click", () => {
  it("clicks the center of the text in screen points", async () => {
    const { ctx, input } = clicking([{ words: [word("Accept", 400)] }]);
    await visualClick.execute({ element_description: "accept" }, ctx);
    expect(input).toHaveBeenCalledWith({
      type: "click",
      x: 225,
      y: 60,
      button: "left",
      count: 1,
      target: "accept",
    });
  });

  it("clicks nothing when the text appears more than once", async () => {
    const { ctx, input } = clicking([{ words: [word("OK", 0)] }, { words: [word("OK", 600)] }]);
    const result = await visualClick.execute({ element_description: "OK" }, ctx);
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(input).not.toHaveBeenCalled();
  });

  it("clicks the occurrence asked for", async () => {
    const { ctx, input } = clicking([{ words: [word("OK", 0)] }, { words: [word("OK", 600)] }]);
    await visualClick.execute({ element_description: "OK", occurrence: 2 }, ctx);
    expect(input).toHaveBeenCalledWith(expect.objectContaining({ x: 325 }));
  });

  it("fails when the text is not there", async () => {
    const { ctx, input } = clicking([]);
    expect(await visualClick.execute({ element_description: "Buy" }, ctx)).toMatchObject({
      ok: false,
    });
    expect(input).not.toHaveBeenCalled();
  });
});

function asking(overrides: Partial<ToolContext>) {
  const asked: Approval[] = [];
  const ctx = testContext({
    approvals: { request: async (approval) => void asked.push(approval) },
    ...overrides,
  });
  return { ctx, asked };
}

describe("vision_guardian", () => {
  it("does not start watching until the user confirms", async () => {
    const enable = vi.fn(async (seconds: number) => seconds);
    const base = testContext().vision;
    const { ctx, asked } = asking({ vision: vision({ guardian: { ...base.guardian, enable } }) });
    const result = await visionGuardian.execute({ action: "enable", seconds: 5 }, ctx);
    expect(result).toMatchObject({ ok: true, output: expect.stringContaining("NOT done yet") });
    expect(enable).not.toHaveBeenCalled();
    await asked[0]?.run();
    expect(enable).toHaveBeenCalledWith(30);
  });
});

describe("camera_bus", () => {
  it.each(["start", "gestures_on"])("asks before %s", async (action) => {
    const start = vi.fn(async () => undefined);
    const base = testContext().vision;
    const { ctx, asked } = asking({ vision: vision({ camera: { ...base.camera, start } }) });
    await cameraBus.execute({ action }, ctx);
    expect(start).not.toHaveBeenCalled();
    await asked[0]?.run();
    expect(start).toHaveBeenCalledWith({ gestures: action === "gestures_on" });
  });

  it("cannot look while the camera is off", async () => {
    expect(await cameraBus.execute({ action: "look" }, testContext())).toMatchObject({
      ok: false,
    });
  });
});
