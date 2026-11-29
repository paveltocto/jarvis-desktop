import { describe, expect, it, vi } from "vitest";
import { createDocumentStore } from "../../data/document-store";
import { addTask, MAX_TASKS, pendingTasks, type TasksDocument } from "../../data/tasks";
import { REMOTE_TOOLS } from "../../remote/telegram-agent";
import { memoryBackend, testContext } from "../testing/context";
import { agentTask } from "./agent-task";
import { showHologram } from "./show-hologram";

const stored = () => createDocumentStore(memoryBackend());

describe("agent_task", () => {
  it("lists unfinished tasks by priority, then due date", async () => {
    const ctx = testContext({ store: stored() });
    for (const args of [
      { title: "low", priority: "low", due: "2026-01-02" },
      { title: "medium, no date" },
      { title: "medium, dated", due: "2026-03-01" },
      { title: "high", priority: "high" },
    ]) {
      expect(await agentTask.execute({ action: "add", ...args }, ctx)).toMatchObject({ ok: true });
    }
    const list = await agentTask.execute({ action: "list" }, ctx);
    const titles = (list.ok ? list.output : "").split("\n").map((line) => line.split(" [")[0]);
    expect(titles).toEqual(["- high", "- medium, dated", "- medium, no date", "- low"]);
  });

  it("completes, reprioritizes and removes by id", async () => {
    const store = stored();
    const ctx = testContext({ store });
    await agentTask.execute({ action: "add", title: "a" }, ctx);
    const id = async () => (await store.read<TasksDocument>("tasks"))?.[0]?.id;
    const task_id = await id();
    await agentTask.execute({ action: "set_priority", task_id, priority: "high" }, ctx);
    await agentTask.execute({ action: "complete", task_id }, ctx);
    expect(await store.read("tasks")).toMatchObject([{ priority: "high", done: true }]);
    const pending = await agentTask.execute({ action: "list" }, ctx);
    expect(pending.ok && pending.output).toContain("no unfinished");
    const all = await agentTask.execute({ action: "list", include_done: true }, ctx);
    expect(all.ok && all.output).toContain("done");
    await agentTask.execute({ action: "remove", task_id }, ctx);
    expect(await store.read("tasks")).toEqual([]);
  });

  it("reports bad input without changing the list", async () => {
    const store = stored();
    const ctx = testContext({ store });
    for (const args of [
      { action: "add" },
      { action: "add", title: "a", priority: "urgent" },
      { action: "add", title: "a", due: "2026-02-30" },
      { action: "add", title: "a", due: "tomorrow" },
      { action: "complete", task_id: "missing" },
      { action: "set_priority", task_id: "missing" },
      { action: "run", task_id: "missing" },
    ]) {
      expect(await agentTask.execute(args, ctx)).toMatchObject({
        ok: false,
        code: "invalid_arguments",
      });
    }
    expect(await store.read("tasks")).toBeNull();
  });

  it("makes room by dropping a finished task, never an unfinished one", () => {
    let tasks: TasksDocument = [];
    for (let n = 0; n < MAX_TASKS; n++) tasks = addTask(tasks, { title: `${n}` }, `id${n}`, n);
    expect(() => addTask(tasks, { title: "extra" }, "extra", 0)).toThrow(/Complete or remove/);
    tasks = tasks.map((task) => (task.id === "id5" ? { ...task, done: true } : task));
    const next = addTask(tasks, { title: "extra" }, "extra", 0);
    expect(next).toHaveLength(MAX_TASKS);
    expect(next.some((task) => task.id === "id5")).toBe(false);
    expect(pendingTasks(next)).toHaveLength(MAX_TASKS);
  });
});

describe("show_hologram", () => {
  const context = () => {
    const show = vi.fn().mockResolvedValue(undefined);
    const openUrl = vi.fn().mockResolvedValue(undefined);
    const base = testContext();
    return {
      show,
      openUrl,
      ctx: testContext({
        hologram: { show, close: async () => undefined },
        web: { ...base.web, openUrl },
      }),
    };
  };

  it("sends HTML to the window", async () => {
    const { ctx, show, openUrl } = context();
    await showHologram.execute({ action: "show", html: "<p>hi</p>" }, ctx);
    expect(show).toHaveBeenCalledWith("<p>hi</p>");
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("opens addresses in the browser, never in the window", async () => {
    const { ctx, show, openUrl } = context();
    await showHologram.execute({ action: "open_url", url: "https://example.com/a" }, ctx);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
    expect(show).not.toHaveBeenCalled();
  });

  it("refuses other kinds of address and content over 50 KB", async () => {
    const { ctx, show, openUrl } = context();
    for (const args of [
      { action: "open_url", url: "file:///etc/passwd" },
      { action: "open_url", url: "javascript:alert(1)" },
      { action: "open_url", url: "example.com" },
      { action: "show", html: "é".repeat(30_000) },
    ]) {
      expect(await showHologram.execute(args, ctx)).toMatchObject({
        ok: false,
        code: "invalid_arguments",
      });
    }
    expect(show).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("does not claim to show anything when the window is refused", async () => {
    const result = await showHologram.execute({ action: "show", html: "<p>hi</p>" }, testContext());
    expect(result.ok).toBe(false);
  });

  it("cannot be used from Telegram", () => {
    expect(REMOTE_TOOLS).not.toContain("show_hologram");
    expect(REMOTE_TOOLS).not.toContain("agent_task");
  });
});
