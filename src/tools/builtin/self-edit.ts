import { parseSettingChange, SETTING_KEYS } from "../../config";
import { InvalidInput } from "../../data/records";
import { askUser } from "../approval";
import { oneOf, optionalText, requiredText } from "../args";
import { parseParameters } from "../tool-parameters";
import type { ToolContext, ToolDefinition, ToolResult, UserTool } from "../types";
import { failureFrom, ok } from "../types";
import { SANDBOX_RULES } from "../user-tools";

const ACTIONS = ["list_tools", "update_tool", "remove_tool", "set_setting"] as const;

function describe(tool: UserTool): string {
  return `${tool.name}: ${tool.description}\nParameters: ${JSON.stringify(tool.parameters)}\nCode:\n${tool.code}`;
}

async function savedTool(ctx: ToolContext, name: string): Promise<UserTool> {
  const tool = (await ctx.scripts.listTools()).find((item) => item.name === name);
  if (!tool) throw new InvalidInput(`There is no saved tool named "${name}".`);
  return tool;
}

/** Replaces only the fields the model gave. */
async function updateTool(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const current = await savedTool(ctx, requiredText(args, "name", 60));
  const description = optionalText(args, "description");
  const code = optionalText(args, "code");
  const parameters = parseParameters(args);
  if (!description && !code && !parameters) {
    throw new InvalidInput("Give a new description, parameters_json or code.");
  }
  await ctx.scripts.saveTool(
    {
      name: current.name,
      description: description || current.description,
      parameters: parameters ?? current.parameters,
      code: code || current.code,
    },
    true,
  );
  return ok(
    `Updated "${current.name}". A new description or parameters reach you from the next conversation.`,
  );
}

/**
 * Redesign of legacy `self_edit`, which rewrote the app's own source. This one
 * changes only the saved tools and a few harmless settings.
 */
export const selfEdit: ToolDefinition = {
  name: "self_edit",
  description: `Manages the tools the user saved, and a few settings. It cannot change JARVIS itself. Actions: 'list_tools' returns each saved tool with its code; 'update_tool' replaces the fields you give (the user sees the new version and must allow it); 'remove_tool' (the user must allow it); 'set_setting' changes one of ${SETTING_KEYS.join(", ")} (asks the user to confirm in the window). Only use it when the user asks. For code: ${SANDBOX_RULES}`,
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      name: { type: "string", description: "Saved tool name, for update_tool and remove_tool." },
      description: { type: "string" },
      parameters_json: { type: "string", description: "JSON Schema of args." },
      code: { type: "string" },
      setting: { type: "string", enum: SETTING_KEYS, description: "For set_setting." },
      value: { type: "string", description: "New value, for set_setting." },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      switch (oneOf(args.action, ACTIONS)) {
        case "list_tools": {
          const tools = await ctx.scripts.listTools();
          return ok(tools.length ? tools.map(describe).join("\n\n") : "There are no saved tools.");
        }
        case "update_tool":
          return await updateTool(args, ctx);
        case "remove_tool": {
          const name = requiredText(args, "name", 60);
          await ctx.scripts.removeTool(name);
          return ok(`Removed "${name}".`);
        }
        case "set_setting": {
          const change = parseSettingChange(
            oneOf(args.setting, SETTING_KEYS, "setting"),
            requiredText(args, "value", 80),
          );
          return await askUser(ctx, {
            title: `Change the setting ${change.key}?`,
            detail: `New value: ${change.value}\nThe voice session restarts if it needs to.`,
            confirmLabel: "Change",
            run: () => ctx.settings.change(change),
          });
        }
      }
    } catch (error) {
      return failureFrom(error);
    }
  },
};
