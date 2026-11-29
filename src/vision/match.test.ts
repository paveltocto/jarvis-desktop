import { describe, expect, it } from "vitest";
import type { TextLine } from "../tools/types";
import { findText, normalize, toScreenPoint } from "./match";

const line = (...texts: string[]): TextLine => ({
  words: texts.map((text, index) => ({
    text,
    x0: index * 100,
    y0: 10,
    x1: index * 100 + 80,
    y1: 30,
  })),
});

describe("findText", () => {
  it("ignores case, accents and punctuation", () => {
    expect(normalize("¡Configuración!")).toBe("configuracion");
    expect(findText([line("Configuración…")], "configuracion")).toHaveLength(1);
  });

  it("joins consecutive words and returns their center", () => {
    const [match] = findText([line("Please", "Sign", "In", "now")], "sign in");
    expect(match).toEqual({ text: "Sign In", x: 190, y: 20 });
  });

  it("matches whole words only", () => {
    expect(findText([line("Resend", "code")], "send")).toEqual([]);
  });

  it("returns every occurrence", () => {
    expect(findText([line("Open", "Open"), line("Open")], "open")).toHaveLength(3);
  });

  it("finds nothing for an empty target", () => {
    expect(findText([line("a")], " … ")).toEqual([]);
  });
});

describe("toScreenPoint", () => {
  it("scales pixels to points and adds the display origin", () => {
    const shot = {
      jpegBase64: "",
      imageWidth: 3000,
      imageHeight: 2000,
      x: -1500,
      y: 100,
      width: 1500,
      height: 1000,
    };
    expect(toScreenPoint(shot, { text: "", x: 300, y: 400 })).toEqual({ x: -1350, y: 300 });
  });
});
