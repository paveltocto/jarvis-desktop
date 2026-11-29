import { describe, expect, it } from "vitest";
import { COOLDOWN_MS, GestureHold, HOLD_MS } from "./gesture-hold";

describe("GestureHold", () => {
  it("needs the gesture to be held", () => {
    const hold = new GestureHold();
    expect(hold.feed("Victory", 0.9, 0)).toBeNull();
    expect(hold.feed("Victory", 0.9, HOLD_MS - 1)).toBeNull();
    expect(hold.feed("Victory", 0.9, HOLD_MS)).toBe("start_conversation");
  });

  it("fires once until released", () => {
    const hold = new GestureHold();
    hold.feed("Closed_Fist", 0.9, 0);
    expect(hold.feed("Closed_Fist", 0.9, HOLD_MS)).toBe("mute");
    expect(hold.feed("Closed_Fist", 0.9, HOLD_MS + 10_000)).toBeNull();
  });

  it("waits between gestures", () => {
    const hold = new GestureHold();
    hold.feed("Victory", 0.9, 0);
    hold.feed("Victory", 0.9, HOLD_MS);
    hold.feed("Open_Palm", 0.9, HOLD_MS + 1);
    expect(hold.feed("Open_Palm", 0.9, HOLD_MS * 2 + 1)).toBeNull();
    expect(hold.feed("Open_Palm", 0.9, HOLD_MS + COOLDOWN_MS)).toBe("end_conversation");
  });

  it("ignores unsure and unknown gestures", () => {
    const hold = new GestureHold();
    for (const [name, score] of [
      ["Victory", 0.3],
      ["Thumb_Up", 0.99],
      [null, 1],
    ] as const) {
      hold.feed(name, score, 0);
      expect(hold.feed(name, score, HOLD_MS * 3)).toBeNull();
    }
  });
});
