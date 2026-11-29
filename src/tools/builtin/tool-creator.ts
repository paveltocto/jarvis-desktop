import { USER_TOOL_PREFIX } from "../names";
import { requiredText } from "../args";
import { parseParameters } from "../tool-parameters";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";
import { SANDBOX_RULES } from "../user-tools";

/** Ported from legacy `tool_creator`, which wrote Python modules and loaded them without asking. */
export const toolCreator: ToolDefinition = {
  name: "tool_creator",
  description: `Saves a reusable JavaScript tool. Use it only when the user asks for a new tool. The user sees the whole tool and must allow it, and is asked again before each run. The name gets the prefix '${USER_TOOL_PREFIX}'. ${SANDBOX_RULES}`,
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short snake_case name." },
      description: {
        type: "string",
        description: "What it does: one line, at most 300 characters.",
      },
      parameters_json: {
        type: "string",
        description:
          'JSON Schema of args, for example {"type":"object","properties":{"n":{"type":"number"}},"required":["n"]}. At most 8 properties of type string, number, integer or boolean.',
      },
      code: { type: "string", description: "The function body." },
    },
    required: ["name", "description", "code"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      const requested = requiredText(args, "name", 60);
      const name = requested.startsWith(USER_TOOL_PREFIX)
        ? requested
        : `${USER_TOOL_PREFIX}${requested}`;
      await ctx.scripts.saveTool(
        {
          name,
          description: requiredText(args, "description", 300),
          parameters: parseParameters(args) ?? { type: "object", properties: {}, required: [] },
          code: requiredText(args, "code", 1_000),
        },
        false,
      );
      return ok(
        `Saved "${name}". You cannot call it in this conversation: it is available from the next one. Tell the user.`,
      );
    } catch (error) {
      return failureFrom(error);
    }
  },
};
