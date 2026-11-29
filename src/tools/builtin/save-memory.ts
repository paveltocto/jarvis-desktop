import type { MemoryDocument } from "../../data/records";
import { memoryEntry, rememberEntry } from "../../data/records";
import { reviewable, showHidden } from "../../data/review";
import { askUser } from "../approval";
import type { ToolDefinition } from "../types";
import { failureFrom } from "../types";

/** Ported from legacy `save_memory` (memory/memory_manager.py). */
export const saveMemory: ToolDefinition = {
  name: "save_memory",
  description:
    "Saves a fact about the user or their preferences to long-term memory, so it is remembered in future conversations. Use it when the user asks you to remember something or states a lasting preference. Saving the same category and key replaces the old value. The user must confirm in the JARVIS window before it is saved.",
  parameters: {
    type: "object",
    properties: {
      category: {
        type: "string",
        description:
          "Group for the fact, for example 'preferences', 'people', 'notes' or 'habits'.",
      },
      key: {
        type: "string",
        description: "Short name for the fact, for example 'coffee' or 'sister_name'.",
      },
      value: { type: "string", description: "The fact itself, in one short sentence." },
    },
    required: ["category", "key", "value"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      const entry = memoryEntry(args.category, args.key, args.value);
      const category = reviewable(entry.category, "category");
      const key = reviewable(entry.key, "key");
      const value = reviewable(entry.value, "value");
      const current = await ctx.store.read<MemoryDocument>("memory");
      const previous = current?.[category]?.[key]?.value;
      return await askUser(ctx, {
        title: "Let JARVIS remember this?",
        detail: `${category} / ${key}:\n${value}${previous === undefined ? "" : `\n\nReplaces:\n${showHidden(previous)}`}`,
        confirmLabel: "Remember",
        run: async () => {
          await ctx.store.update<MemoryDocument>("memory", (stored) =>
            rememberEntry(stored, category, key, value),
          );
          return `Saved to memory: ${category} / ${key}.`;
        },
      });
    } catch (error) {
      return failureFrom(error);
    }
  },
};
