import { jsonObject, requiredText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";
import { SANDBOX_RULES } from "../user-tools";

const MAX_CODE_CHARS = 1_000;

/**
 * Ported from legacy `code_helper` and `auto_programmer`, which ran generated
 * Python with full access to the computer.
 */
export const codeHelper: ToolDefinition = {
  name: "code_helper",
  description: `Writes and runs a short JavaScript script once, for calculations and for processing text or data that you already have. The user sees the whole script and must allow it. ${SANDBOX_RULES}`,
  parameters: {
    type: "object",
    properties: {
      code: { type: "string", description: "The function body, for example 'return args.n * 2;'." },
      input_json: { type: "string", description: "The script's args as a JSON object. Short." },
    },
    required: ["code"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      const output = await ctx.scripts.run(
        requiredText(args, "code", MAX_CODE_CHARS),
        jsonObject(args, "input_json") ?? {},
      );
      return ok(output ? `Script output:\n${output}` : "The script ran and returned nothing.");
    } catch (error) {
      return failureFrom(error);
    }
  },
};
