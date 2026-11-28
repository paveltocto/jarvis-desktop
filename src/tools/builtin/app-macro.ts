import { oneOf, requiredText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";

/** The standard macOS shortcuts, which nearly every app follows. */
export const MACRO_KEYS = {
  new_document: "cmd+n",
  new_tab: "cmd+t",
  open_file: "cmd+o",
  save: "cmd+s",
  print: "cmd+p",
  find: "cmd+f",
  select_all: "cmd+a",
  copy: "cmd+c",
  paste: "cmd+v",
  undo: "cmd+z",
  redo: "cmd+shift+z",
  close_window: "cmd+w",
} as const;
type Macro = keyof typeof MACRO_KEYS;
const MACROS = Object.keys(MACRO_KEYS) as Macro[];

/** Ported from legacy `app_macro`. */
export const appMacro: ToolDefinition = {
  name: "app_macro",
  description:
    "Opens an app and presses one of its standard shortcuts (new document, save, find, copy and so on). The user must allow it in a dialog. It cannot change fonts or use menus; native_ui can script some apps.",
  parameters: {
    type: "object",
    properties: {
      app: { type: "string", description: "Application name." },
      action: { type: "string", enum: MACROS },
    },
    required: ["app", "action"],
  },
  platforms: ["macos"],
  requires: ["mouse_keyboard", "open_app"],
  async execute(args, ctx) {
    try {
      const app = requiredText(args, "app", 100);
      const keys = MACRO_KEYS[oneOf(args.action, MACROS)];
      await ctx.computer.input({ type: "keys", keys }, app);
      return ok(`Pressed ${keys} in ${app}. The effect in the app is not checked.`);
    } catch (error) {
      return failureFrom(error);
    }
  },
};
