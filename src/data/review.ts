/**
 * Text the user has to read before it is stored or run. A confirmation is only
 * worth something when it shows what will really be used.
 */
import { InvalidInput } from "./records";

/**
 * Control, format (zero width, bidirectional overrides, tags) and line
 * separator characters, except new line and tab. They are invisible or reorder
 * text. At least as strict as `is_deceptive` in `automation.rs`.
 */
const HIDDEN = /(?![\n\t])[\p{Cc}\p{Cf}\u2028\u2029]/gu;

export function hasHiddenCharacters(text: string): boolean {
  return text.search(HIDDEN) !== -1;
}

/** The text with every hidden character written out, such as `\u{202E}`. */
export function showHidden(text: string): string {
  return text.replace(HIDDEN, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return `\\u{${code.toString(16).toUpperCase()}}`;
  });
}

/** Refuses text with hidden characters and, for one-line fields, line breaks. */
export function reviewable(text: string, field: string, lines: "one" | "many" = "one"): string {
  if (hasHiddenCharacters(text)) {
    throw new InvalidInput(`${field} contains invisible or control characters.`);
  }
  if (lines === "one" && /[\n\t]/.test(text)) {
    throw new InvalidInput(`${field} must be a single line.`);
  }
  return text;
}
