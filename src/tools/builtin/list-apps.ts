import { optionalText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";

const MAX_LISTED = 150;

export const listApps: ToolDefinition = {
  name: "list_apps",
  description:
    "Lists the applications installed on this computer, optionally only those whose name contains some text. Use it to find the exact name for open_app.",
  parameters: {
    type: "object",
    properties: { filter: { type: "string" } },
  },
  platforms: ["macos", "windows"],
  requires: ["list_apps"],
  async execute(args, ctx) {
    try {
      const filter = optionalText(args, "filter").toLowerCase();
      const names = (await ctx.computer.listApps())
        .map((app) => app.name)
        .filter((name) => name.toLowerCase().includes(filter));
      if (names.length === 0) return ok("No installed application matches.");
      const shown = names.slice(0, MAX_LISTED);
      const rest = names.length - shown.length;
      return ok(shown.join(", ") + (rest > 0 ? ` (and ${rest} more; use filter)` : ""));
    } catch (error) {
      return failureFrom(error);
    }
  },
};
