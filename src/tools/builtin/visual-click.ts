import { findText, toScreenPoint } from "../../vision/match";
import { boundedInteger, requiredText } from "../args";
import type { ToolDefinition } from "../types";
import { fail, failureFrom, ok } from "../types";

const MAX_LISTED = 8;
/** Small interface text needs more pixels than a description does. */
const OCR_WIDTH = 3_600;

/** Ported from legacy `visual_click`. */
export const visualClick: ToolDefinition = {
  name: "visual_click",
  description:
    "Clicks on text that is visible on the main screen, such as a button or link label. Give the exact visible text; it cannot find icons or describe positions. The user must allow the click in a dialog.",
  parameters: {
    type: "object",
    properties: {
      element_description: { type: "string", description: "The exact text shown on screen." },
      occurrence: {
        type: "integer",
        description: "Which one when the text appears several times, starting at 1.",
      },
    },
    required: ["element_description"],
  },
  platforms: ["macos", "windows"],
  requires: ["screen_capture", "mouse_keyboard"],
  async execute(args, ctx) {
    try {
      const target = requiredText(args, "element_description", 80);
      const shot = await ctx.vision.capture({ monitor: 0, hideSelf: true, maxWidth: OCR_WIDTH });
      const matches = findText(await ctx.vision.readText(shot.jpegBase64), target);
      if (matches.length === 0) {
        return fail("failed", `The text "${target}" was not found on the screen. Nothing clicked.`);
      }
      const wanted =
        args.occurrence === undefined ? null : boundedInteger(args, "occurrence", 1, 1, 100);
      if (wanted === null && matches.length > 1) {
        const places = matches.slice(0, MAX_LISTED).map((match, index) => {
          const { x, y } = toScreenPoint(shot, match);
          return `${index + 1}: at ${x}, ${y}`;
        });
        return fail(
          "invalid_arguments",
          `"${target}" appears ${matches.length} times. Nothing clicked. Say which with occurrence (top to bottom):\n${places.join("\n")}`,
        );
      }
      const match = matches[(wanted ?? 1) - 1];
      if (!match) return fail("invalid_arguments", `There are only ${matches.length} matches.`);
      const done = await ctx.computer.input({
        type: "click",
        ...toScreenPoint(shot, match),
        button: "left",
        count: 1,
        target,
      });
      return ok(`The user allowed it. ${done} The effect on screen is not checked.`);
    } catch (error) {
      return failureFrom(error);
    }
  },
};
