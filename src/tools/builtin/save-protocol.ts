import type { ProtocolsDocument } from "../../data/records";
import { saveProtocol } from "../../data/records";
import { reviewable, showHidden } from "../../data/review";
import { askUser } from "../approval";
import type { ToolDefinition } from "../types";
import { failureFrom } from "../types";

/** Creates or replaces a protocol. Protocols change how JARVIS behaves, so only save what the user asked for. */
export const saveProtocolTool: ToolDefinition = {
  name: "save_protocol",
  description:
    "Creates or replaces a named protocol: a set of instructions the user wants to reuse, activated later by name with activate_protocol. Save one only when the user explicitly asks for it, and only with instructions the user dictated or approved. The user must confirm in the JARVIS window before it is saved.",
  parameters: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "Short name, for example 'focus' or 'morning routine'.",
      },
      instructions: {
        type: "string",
        description: "What JARVIS should do when the protocol is activated.",
      },
    },
    required: ["name", "instructions"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      const [entry] = Object.entries(saveProtocol(null, args.name, args.instructions));
      const [rawName, rawInstructions] = entry ?? ["", ""];
      const name = reviewable(rawName, "name");
      const instructions = reviewable(rawInstructions, "instructions", "many");
      const previous = (await ctx.store.read<ProtocolsDocument>("protocols"))?.[name];
      return await askUser(ctx, {
        title: `Save the protocol "${name}"?`,
        detail: `JARVIS follows these instructions when you activate it:\n\n${instructions}${previous === undefined ? "" : `\n\nReplaces:\n${showHidden(previous)}`}`,
        confirmLabel: "Save protocol",
        run: async () => {
          await ctx.store.update<ProtocolsDocument>("protocols", (current) =>
            saveProtocol(current, name, instructions),
          );
          return `Protocol "${name}" saved.`;
        },
      });
    } catch (error) {
      return failureFrom(error);
    }
  },
};
