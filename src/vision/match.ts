/** Finding a piece of text among the lines read from a picture. */
import type { ScreenShot, TextLine } from "../tools/types";

export interface Match {
  /** The text as it was read. */
  text: string;
  /** Center of the match in picture pixels. */
  x: number;
  y: number;
}

/** Ignores case, accents and punctuation, which OCR often gets wrong. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Runs of whole words in one line that spell the target. Whole words only:
 * "send" must not match inside "resend".
 */
export function findText(lines: TextLine[], target: string): Match[] {
  const wanted = normalize(target);
  if (!wanted) return [];
  const matches: Match[] = [];
  for (const { words } of lines) {
    for (let start = 0; start < words.length; start++) {
      if (!normalize(words[start]?.text ?? "")) continue;
      let joined = "";
      for (let end = start; end < words.length && joined.length < wanted.length; end++) {
        joined += normalize(words[end]?.text ?? "");
        if (joined !== wanted) continue;
        const run = words.slice(start, end + 1);
        const left = Math.min(...run.map((word) => word.x0));
        const right = Math.max(...run.map((word) => word.x1));
        const top = Math.min(...run.map((word) => word.y0));
        const bottom = Math.max(...run.map((word) => word.y1));
        matches.push({
          text: run.map((word) => word.text).join(" "),
          x: (left + right) / 2,
          y: (top + bottom) / 2,
        });
      }
    }
  }
  return matches;
}

/** From picture pixels to the screen points where the mouse moves. */
export function toScreenPoint(shot: ScreenShot, match: Match): { x: number; y: number } {
  return {
    x: Math.round(shot.x + (match.x * shot.width) / shot.imageWidth),
    y: Math.round(shot.y + (match.y * shot.height) / shot.imageHeight),
  };
}
