import { InvalidInput } from "../../data/records";
import { boundedInteger, oneOf, requiredText } from "../args";
import type { InputRequest, ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";

const ACTIONS = [
  "click",
  "double_click",
  "right_click",
  "move",
  "scroll",
  "type",
  "press",
] as const;
const DIRECTIONS = ["up", "down", "left", "right"] as const;
const MAX_SCROLL_STEPS = 50;

function coordinate(args: Record<string, unknown>, key: "x" | "y"): number {
  const value = Number(args[key] ?? NaN);
  if (!Number.isFinite(value)) throw new InvalidInput(`${key} is required.`);
  return Math.round(value);
}

export function toInput(args: Record<string, unknown>): InputRequest {
  const action = oneOf(args.action, ACTIONS);
  switch (action) {
    case "click":
    case "double_click":
    case "right_click":
      return {
        type: "click",
        x: coordinate(args, "x"),
        y: coordinate(args, "y"),
        button: action === "right_click" ? "right" : "left",
        count: action === "double_click" ? 2 : 1,
      };
    case "move":
      return { type: "move", x: coordinate(args, "x"), y: coordinate(args, "y") };
    case "scroll": {
      const direction = oneOf(args.direction, DIRECTIONS, "direction");
      const amount = boundedInteger(args, "amount", 5, 1, MAX_SCROLL_STEPS);
      const signed = direction === "up" || direction === "left" ? -amount : amount;
      return direction === "up" || direction === "down"
        ? { type: "scroll", horizontal: 0, vertical: signed }
        : { type: "scroll", horizontal: signed, vertical: 0 };
    }
    case "type":
      // Not trimmed: leading spaces and final new lines are part of the text.
      if (typeof args.text !== "string" || !args.text.trim()) {
        throw new InvalidInput("text is required.");
      }
      return { type: "type", text: args.text };
    case "press":
      return { type: "keys", keys: requiredText(args, "keys", 60) };
  }
}

/** Ported from legacy `computer_control`. Screenshots are `screen_vision`. */
export const computerControl: ToolDefinition = {
  name: "computer_control",
  description:
    "Controls the mouse and keyboard: click, double_click, right_click, move, scroll, type text, or press a shortcut such as 'cmd+s' or 'return'. The user must allow every action in a dialog. Keys go to the app in front (use window_control to focus it first). Coordinates are screen points; to click on visible text use visual_click instead of guessing them.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      x: { type: "integer" },
      y: { type: "integer" },
      text: { type: "string", description: "For type. At most 1000 characters." },
      keys: { type: "string", description: "For press, for example 'cmd+shift+t'." },
      direction: { type: "string", enum: DIRECTIONS, description: "For scroll." },
      amount: { type: "integer", description: "Scroll steps, 1-50." },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows"],
  requires: ["mouse_keyboard"],
  async execute(args, ctx) {
    try {
      const done = await ctx.computer.input(toInput(args));
      return ok(
        `The user allowed it and it was sent. ${done} The effect on screen is not checked.`,
      );
    } catch (error) {
      return failureFrom(error);
    }
  },
};
