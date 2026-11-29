import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, parseSettingChange, withSettingChange } from "../../config";
import { isRuleExcluded } from "../../rules/model";
import { REMOTE_TOOLS } from "../../remote/telegram-agent";
import { createToolRegistry } from "..";
import { testContext } from "../testing/context";
import type { Approval, ScriptsApi, ToolContext, UserTool, UserToolDraft } from "../types";
import { userToolDefinition } from "../user-tools";
import { codeHelper } from "./code-helper";
import { selfEdit } from "./self-edit";
import { toolCreator } from "./tool-creator";

const saved: UserTool = {
  name: "custom_double",
  description: "Doubles a number.",
  parameters: { type: "object", properties: { n: { type: "number" } }, required: ["n"] },
  code: "return args.n * 2;",
  updatedAtMs: 0,
};

function withScripts(overrides: Partial<ScriptsApi>): ToolContext {
  const base = testContext();
  return { ...base, scripts: { ...base.scripts, ...overrides } };
}

function recordingSaves() {
  const saves: [UserToolDraft, boolean][] = [];
  const ctx = withScripts({
    listTools: async () => [saved],
    saveTool: async (tool, replace) => {
      saves.push([tool, replace]);
    },
  });
  return { ctx, saves };
}

describe("code_helper", () => {
  it("runs the script with its input and reports the output", async () => {
    const ctx = withScripts({ run: async (code, input) => `${code} ${JSON.stringify(input)}` });
    const result = await codeHelper.execute({ code: "return args.n;", input_json: '{"n":1}' }, ctx);
    expect(result).toEqual({ ok: true, output: 'Script output:\nreturn args.n; {"n":1}' });
  });

  it("fails when the user does not allow it", async () => {
    const ctx = withScripts({ run: () => Promise.reject(new Error("the user did not allow it")) });
    const result = await codeHelper.execute({ code: "return 1;" }, ctx);
    expect(result).toMatchObject({ ok: false, error: "the user did not allow it" });
  });

  it("refuses input that is not a JSON object, and long code, without running", async () => {
    const ctx = testContext();
    for (const args of [{ code: "return 1;", input_json: "[1]" }, { code: "x".repeat(1_001) }]) {
      expect(await codeHelper.execute(args, ctx)).toMatchObject({
        ok: false,
        code: "invalid_arguments",
      });
    }
  });
});

describe("tool_creator", () => {
  it("adds the prefix and says the tool is not callable yet", async () => {
    const { ctx, saves } = recordingSaves();
    const result = await toolCreator.execute(
      {
        name: "double",
        description: "Doubles a number.",
        parameters_json: '{"properties":{"n":{"type":"number"}}}',
        code: "return args.n * 2;",
      },
      ctx,
    );
    expect(saves).toEqual([
      [
        {
          name: "custom_double",
          description: "Doubles a number.",
          parameters: { type: "object", properties: { n: { type: "number" } }, required: [] },
          code: "return args.n * 2;",
        },
        false,
      ],
    ]);
    expect(result.ok && result.output).toContain("from the next one");
  });

  it("reports that nothing was saved when the backend refuses", async () => {
    const result = await toolCreator.execute(
      { name: "custom_a", description: "A.", code: "return 1;" },
      withScripts({ saveTool: () => Promise.reject(new Error("the user did not allow it")) }),
    );
    expect(result.ok).toBe(false);
  });
});

describe("self_edit", () => {
  it("updates only the fields it is given", async () => {
    const { ctx, saves } = recordingSaves();
    await selfEdit.execute(
      { action: "update_tool", name: "custom_double", code: "return args.n + args.n;" },
      ctx,
    );
    expect(saves).toEqual([
      [
        {
          name: saved.name,
          description: saved.description,
          parameters: saved.parameters,
          code: "return args.n + args.n;",
        },
        true,
      ],
    ]);
  });

  it("does not save an update without changes or of a missing tool", async () => {
    const { ctx, saves } = recordingSaves();
    for (const args of [{ name: "custom_double" }, { name: "custom_missing", code: "return 1;" }]) {
      const result = await selfEdit.execute({ action: "update_tool", ...args }, ctx);
      expect(result.ok).toBe(false);
    }
    expect(saves).toEqual([]);
  });

  it("lists saved tools with their code", async () => {
    const result = await selfEdit.execute({ action: "list_tools" }, recordingSaves().ctx);
    expect(result.ok && result.output).toContain(saved.code);
  });

  it("changes a setting only after the user confirms in the window", async () => {
    const asked: Approval[] = [];
    const changed: unknown[] = [];
    const ctx = testContext({
      approvals: { request: async (approval) => void asked.push(approval) },
      settings: {
        change: async (change) => {
          changed.push(change);
          return "done";
        },
      },
    });
    const result = await selfEdit.execute(
      { action: "set_setting", setting: "voice", value: "kore" },
      ctx,
    );
    expect(result.ok && result.output).toContain("NOT done yet");
    expect(changed).toEqual([]);
    await asked[0]?.run();
    expect(changed).toEqual([{ key: "voice", value: "Kore" }]);
  });

  it("refuses other settings and invalid values without asking", async () => {
    for (const [setting, value] of [
      ["telegramRemote", "true"],
      ["activationMode", "always_on"],
      ["voice", "Nobody"],
      ["inactivity_timeout_seconds", "3600"],
      ["weather_city", "Lima\nAllow"],
    ]) {
      // testContext rejects any approval request with another message.
      const result = await selfEdit.execute(
        { action: "set_setting", setting, value },
        testContext(),
      );
      expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    }
  });

  it("applies a setting change in the stored shape", () => {
    const change = parseSettingChange("inactivity_timeout_seconds", "30");
    expect(withSettingChange(DEFAULT_SETTINGS, change).inactivityTimeoutMs).toBe(30_000);
  });
});

describe("saved tools", () => {
  it("runs through the backend by name, never with code from the webview", async () => {
    const calls: unknown[] = [];
    const ctx = withScripts({
      runTool: async (name, input) => {
        calls.push([name, input]);
        return "4";
      },
    });
    const registry = createToolRegistry();
    registry.setUserTools([userToolDefinition(saved)]);
    expect(await registry.execute(saved.name, { n: 2 }, ctx)).toEqual({ ok: true, output: "4" });
    expect(calls).toEqual([["custom_double", { n: 2 }]]);
  });

  it("have a prefix no built-in tool uses, so user_profile stays", () => {
    const registry = createToolRegistry();
    registry.setUserTools([]);
    expect(registry.declarations(testContext()).map((tool) => tool.name)).toContain("user_profile");
    expect(isRuleExcluded("user_profile")).toBe(false);
  });

  it("are replaced as a set without touching built-in tools", () => {
    const registry = createToolRegistry();
    const names = () => registry.declarations(testContext()).map((tool) => tool.name);
    const builtIn = names();
    registry.setUserTools([userToolDefinition(saved)]);
    expect(names()).toEqual([...builtIn, "custom_double"]);
    registry.setUserTools([]);
    expect(names()).toEqual(builtIn);
  });

  it("cannot take a built-in name, nor can a built-in take their prefix", () => {
    const registry = createToolRegistry();
    expect(() => registry.setUserTools([codeHelper])).toThrow(/starts with/);
    expect(() => registry.register(userToolDefinition(saved))).toThrow(/reserved/);
  });

  it("and the tools that write them cannot be run by rules or from Telegram", () => {
    for (const name of ["code_helper", "tool_creator", "self_edit", "custom_double"]) {
      expect(isRuleExcluded(name)).toBe(true);
      expect(REMOTE_TOOLS).not.toContain(name);
    }
    expect(REMOTE_TOOLS.some((name) => name.startsWith("custom_"))).toBe(false);
  });
});
