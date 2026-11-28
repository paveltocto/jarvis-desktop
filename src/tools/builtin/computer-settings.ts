import type { Capability } from "../../platform";
import { boundedInteger, oneOf } from "../args";
import type { ComputerSetting, ToolDefinition } from "../types";
import { fail, failureFrom, ok } from "../types";

const ACTIONS = [
  "get_volume",
  "set_volume",
  "mute",
  "unmute",
  "brightness_up",
  "brightness_down",
  "do_not_disturb_on",
  "do_not_disturb_off",
  "low_power_on",
  "low_power_off",
] as const;
type Action = (typeof ACTIONS)[number];

/** Brightness moves in the same steps as the keyboard keys. */
const DEFAULT_BRIGHTNESS_STEPS = 2;
const MAX_BRIGHTNESS_STEPS = 16;

function plan(
  action: Action,
  args: Record<string, unknown>,
): { capability: Capability; setting: ComputerSetting; done: string } | null {
  switch (action) {
    case "get_volume":
      return { capability: "volume", setting: { type: "get_volume" }, done: "" };
    case "set_volume": {
      if (!Number.isFinite(Number(args.value ?? NaN))) return null;
      const percent = boundedInteger(args, "value", 0, 0, 100);
      return {
        capability: "volume",
        setting: { type: "set_volume", percent },
        done: `Volume set to ${percent}%.`,
      };
    }
    case "mute":
    case "unmute":
      return {
        capability: "volume",
        setting: { type: "set_muted", muted: action === "mute" },
        done: action === "mute" ? "Sound muted." : "Sound unmuted.",
      };
    case "brightness_up":
    case "brightness_down": {
      const size = boundedInteger(args, "value", DEFAULT_BRIGHTNESS_STEPS, 1, MAX_BRIGHTNESS_STEPS);
      return {
        capability: "brightness",
        setting: { type: "brightness", steps: action === "brightness_up" ? size : -size },
        // The key press cannot be checked: some external displays ignore it.
        done: `Pressed the brightness ${action === "brightness_up" ? "up" : "down"} key ${size} times. Some external displays ignore it.`,
      };
    }
    case "do_not_disturb_on":
    case "do_not_disturb_off": {
      const enabled = action === "do_not_disturb_on";
      return {
        capability: "do_not_disturb",
        setting: { type: "do_not_disturb", enabled },
        done: `Ran the shortcut that turns Do Not Disturb ${enabled ? "on" : "off"}.`,
      };
    }
    case "low_power_on":
    case "low_power_off": {
      const enabled = action === "low_power_on";
      return {
        capability: "power_mode",
        setting: { type: "low_power", enabled },
        done: `Low Power Mode turned ${enabled ? "on" : "off"}.`,
      };
    }
  }
}

/** Ported from legacy `computer_settings` and `contextual_control`. */
export const computerSettings: ToolDefinition = {
  name: "computer_settings",
  description:
    "Reads or changes this computer's settings: sound volume and mute, screen brightness (in steps, not a percentage), Do Not Disturb, and Low Power Mode (asks for an administrator password).",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      value: {
        type: "integer",
        description: "Volume 0-100 for set_volume; number of steps 1-16 for brightness.",
      },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows"],
  requires: ["volume"],
  async execute(args, ctx) {
    try {
      const action = oneOf(args.action, ACTIONS);
      const planned = plan(action, args);
      if (!planned) return fail("invalid_arguments", "value must be a volume from 0 to 100.");
      if (!ctx.capabilities.includes(planned.capability)) {
        return fail("unsupported", `${action} is not available on this computer.`);
      }
      const answer = await ctx.computer.setting(planned.setting);
      return ok(action === "get_volume" ? `The volume is ${answer ?? "unknown"}%.` : planned.done);
    } catch (error) {
      return failureFrom(error);
    }
  },
};
