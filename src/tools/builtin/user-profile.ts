import type { ProfileDocument } from "../../data/records";
import { InvalidInput, removeProfileValue, setProfileValue } from "../../data/records";
import { reviewable, showHidden } from "../../data/review";
import { askUser } from "../approval";
import type { ToolContext, ToolDefinition, ToolResult } from "../types";
import { failureFrom, ok } from "../types";

/** Ported from legacy `user_profile` (actions/user_profile.py). The legacy version reported success without saving. */
export const userProfile: ToolDefinition = {
  name: "user_profile",
  description:
    "Reads or updates the user's profile: stable facts such as their name, timezone, language or work. 'get' returns everything stored; 'set' saves a key after the user confirms in the JARVIS window; 'remove' deletes a key.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ["get", "set", "remove"], description: "What to do." },
      key: {
        type: "string",
        description:
          "Profile field, for example 'name' or 'timezone'. Required for set and remove.",
      },
      value: { type: "string", description: "Value to store. Required for set." },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      switch (args.action) {
        case "get": {
          const profile = await ctx.store.read<ProfileDocument>("profile");
          const entries = Object.entries(profile ?? {});
          if (entries.length === 0) return ok("The user profile is empty.");
          return ok(entries.map(([key, value]) => `${key}: ${value}`).join("\n"));
        }
        case "set":
          return await askToSet(args, ctx);
        case "remove":
          await ctx.store.update<ProfileDocument>("profile", (current) =>
            removeProfileValue(current, args.key),
          );
          return ok(`Removed from profile: ${String(args.key)}.`);
        default:
          return failureFrom(new InvalidInput('action must be "get", "set" or "remove".'));
      }
    } catch (error) {
      return failureFrom(error);
    }
  },
};

async function askToSet(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const [entry] = Object.entries(setProfileValue(null, args.key, args.value));
  const [rawKey, rawValue] = entry ?? ["", ""];
  const key = reviewable(rawKey, "key");
  const value = reviewable(rawValue, "value");
  const previous = (await ctx.store.read<ProfileDocument>("profile"))?.[key];
  return askUser(ctx, {
    title: "Save this to your profile?",
    detail: `${key}: ${value}${previous === undefined ? "" : `\n\nReplaces:\n${showHidden(previous)}`}`,
    confirmLabel: "Save",
    run: async () => {
      await ctx.store.update<ProfileDocument>("profile", (stored) =>
        setProfileValue(stored, key, value),
      );
      return `Profile updated: ${key}.`;
    },
  });
}
