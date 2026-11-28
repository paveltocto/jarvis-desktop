import { describe, expect, it, vi } from "vitest";
import { RULE_EXCLUDED_TOOLS } from "../../rules/model";
import { REMOTE_TOOLS } from "../../remote/telegram-agent";
import { createToolRegistry } from "..";
import { testContext } from "../testing/context";
import type { ComputerApi, ComputerSetting, InputRequest, WindowInfo } from "../types";
import { appMacro } from "./app-macro";
import { computerControl, toInput } from "./computer-control";
import { computerSettings } from "./computer-settings";
import { terminalAgent } from "./terminal-agent";
import { whatsapp } from "./whatsapp";
import { windowControl } from "./window-control";

const computer = (overrides: Partial<ComputerApi>): ComputerApi => ({
  ...testContext().computer,
  ...overrides,
});

const declined = () => Promise.reject("the user did not allow it");

const GUARDED = [
  "app_macro",
  "camera_bus",
  "computer_control",
  "native_ui",
  "screen_vision",
  "terminal_agent",
  "vision_guardian",
  "visual_click",
  "whatsapp",
];

describe("computer tools are guarded", () => {
  it("cannot be run by rules or from Telegram", () => {
    const names = createToolRegistry()
      .available({
        os: "macos",
        capabilities: ["open_app", "mouse_keyboard", "screen_capture", "shell", "ui_scripting"],
      })
      .map((tool) => tool.name);
    for (const name of GUARDED) {
      expect(names).toContain(name);
      expect(RULE_EXCLUDED_TOOLS).toContain(name);
      expect(REMOTE_TOOLS).not.toContain(name);
    }
  });

  it("are hidden without the platform capability", () => {
    const names = createToolRegistry()
      .available({ os: "windows", capabilities: [] })
      .map((tool) => tool.name);
    for (const name of [...GUARDED, "computer_settings", "window_control", "list_apps"]) {
      expect(names).not.toContain(name);
    }
  });
});

describe("computer_settings", () => {
  it("clamps the volume", async () => {
    const setting = vi.fn(async (value: ComputerSetting) => (value ? null : 0));
    const ctx = testContext({ capabilities: ["volume"], computer: computer({ setting }) });
    await computerSettings.execute({ action: "set_volume", value: 250 }, ctx);
    expect(setting).toHaveBeenCalledWith({ type: "set_volume", percent: 100 });
  });

  it("needs a value to set the volume", async () => {
    const result = await computerSettings.execute({ action: "set_volume" }, testContext());
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
  });

  it("refuses an action the platform cannot do", async () => {
    const ctx = testContext({ capabilities: ["volume"] });
    const result = await computerSettings.execute({ action: "low_power_on" }, ctx);
    expect(result).toMatchObject({ ok: false, code: "unsupported" });
  });

  it("reports a failure from the system", async () => {
    const ctx = testContext({
      capabilities: ["do_not_disturb"],
      computer: computer({ setting: () => Promise.reject("the shortcut did not run") }),
    });
    const result = await computerSettings.execute({ action: "do_not_disturb_on" }, ctx);
    expect(result).toMatchObject({ ok: false, error: "the shortcut did not run" });
  });
});

describe("computer_control", () => {
  it("turns scroll directions into signed steps", () => {
    expect(toInput({ action: "scroll", direction: "up", amount: 3 })).toEqual({
      type: "scroll",
      horizontal: 0,
      vertical: -3,
    });
  });

  it("keeps the spacing of typed text", () => {
    expect(toInput({ action: "type", text: "  a\n" })).toEqual({ type: "type", text: "  a\n" });
  });

  it("needs coordinates to click", async () => {
    const result = await computerControl.execute({ action: "click", x: 1 }, testContext());
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
  });

  it("fails when the user declines", async () => {
    const ctx = testContext({ computer: computer({ input: declined }) });
    const result = await computerControl.execute({ action: "press", keys: "return" }, ctx);
    expect(result).toMatchObject({ ok: false });
  });
});

describe("app_macro", () => {
  it("sends the shortcut to the named app", async () => {
    const input = vi.fn(async (request: InputRequest, open?: string) => `${request.type}${open}`);
    const ctx = testContext({ computer: computer({ input }) });
    await appMacro.execute({ app: "TextEdit", action: "save" }, ctx);
    expect(input).toHaveBeenCalledWith({ type: "keys", keys: "cmd+s" }, "TextEdit");
  });
});

describe("terminal_agent", () => {
  it("reports a failing command as a failure with its output", async () => {
    const ctx = testContext({
      computer: computer({
        runShell: async () => ({ status: 1, stdout: "", stderr: "not found" }),
      }),
    });
    const result = await terminalAgent.execute({ command: "x" }, ctx);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain("not found");
  });

  it("does not claim success when declined", async () => {
    const ctx = testContext({ computer: computer({ runShell: declined }) });
    expect(await terminalAgent.execute({ command: "ls" }, ctx)).toMatchObject({ ok: false });
  });
});

describe("whatsapp", () => {
  it("fails when the message stayed a draft", async () => {
    const ctx = testContext({ computer: computer({ whatsapp: async () => false }) });
    const result = await whatsapp.execute({ phone: "+51999888777", message: "hi" }, ctx);
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).toContain("NOT sent");
  });
});

describe("window_control", () => {
  const windows: WindowInfo[] = [
    { id: 1, appName: "Safari", title: "News" },
    { id: 2, appName: "Safari", title: "Mail" },
    { id: 3, appName: "Notes", title: "Safari tips" },
  ];

  const context = () => {
    const windowAction = vi.fn(async () => undefined);
    return {
      windowAction,
      ctx: testContext({
        computer: computer({ listWindows: async () => windows, windowAction }),
      }),
    };
  };

  it("prefers the app with that exact name", async () => {
    const { ctx, windowAction } = context();
    await windowControl.execute({ sub_action: "focus", target: "safari" }, ctx);
    expect(windowAction).toHaveBeenCalledWith(1, "focus");
  });

  it("does not guess which window to close", async () => {
    const { ctx, windowAction } = context();
    const result = await windowControl.execute({ sub_action: "close", target: "Safari" }, ctx);
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(windowAction).not.toHaveBeenCalled();
  });

  it("fails when nothing matches", async () => {
    const { ctx } = context();
    const result = await windowControl.execute({ sub_action: "focus", target: "Xcode" }, ctx);
    expect(result).toMatchObject({ ok: false });
  });
});
