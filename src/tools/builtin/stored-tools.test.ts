import { describe, expect, it } from "vitest";
import { createDocumentStore } from "../../data/document-store";
import { memoryBackend, memoryReminders, testContext } from "../testing/context";
import type { Approval, ToolContext } from "../types";
import { activateProtocol } from "./activate-protocol";
import { goals } from "./goals";
import { reminder } from "./reminder";
import { removeProtocolTool } from "./remove-protocol";
import { saveProtocolTool } from "./save-protocol";
import { saveMemory } from "./save-memory";
import { userProfile } from "./user-profile";

/** A context that keeps the questions, so a test can answer them. */
function asking(overrides: Partial<ToolContext> = {}) {
  const asked: Approval[] = [];
  const ctx = testContext({
    approvals: {
      request: async (approval) => {
        asked.push(approval);
      },
    },
    ...overrides,
  });
  const confirm = () => asked.shift()?.run();
  return { ctx, asked, confirm };
}

const notDoneYet = { ok: true, output: expect.stringContaining("NOT done yet") };

describe("save_memory", () => {
  it("stores nothing until the user confirms", async () => {
    const backend = memoryBackend();
    const { ctx, asked, confirm } = asking({ store: createDocumentStore(backend) });
    const result = await saveMemory.execute(
      { category: "people", key: "sister", value: "Ana" },
      ctx,
    );
    expect(result).toEqual(notDoneYet);
    expect(backend.documents.memory).toBeUndefined();
    expect(asked[0]?.detail).toBe("people / sister:\nAna");
    expect(await confirm()).toBe("Saved to memory: people / sister.");
    expect(backend.documents.memory).toEqual({ people: { sister: { value: "Ana" } } });
  });

  it("shows the value it replaces", async () => {
    const memory = { people: { sister: { value: "Ana" } } };
    const { ctx, asked } = asking({ store: createDocumentStore(memoryBackend({ memory })) });
    await saveMemory.execute({ category: "people", key: "sister", value: "Eva" }, ctx);
    expect(asked[0]?.detail).toBe("people / sister:\nEva\n\nReplaces:\nAna");
  });

  it("refuses text the user could not read", async () => {
    const { ctx, asked } = asking();
    for (const value of ["a\u200Bb", "a\u202Eb", "one\ntwo"]) {
      expect(await saveMemory.execute({ category: "c", key: "k", value }, ctx)).toMatchObject({
        ok: false,
        code: "invalid_arguments",
      });
    }
    expect(asked).toHaveLength(0);
  });

  it("reports invalid arguments instead of saving", async () => {
    const result = await saveMemory.execute({ category: "", key: "k", value: "v" }, testContext());
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
  });
});

describe("activate_protocol", () => {
  it("returns the instructions of the named protocol", async () => {
    const ctx = testContext({
      store: createDocumentStore(memoryBackend({ protocols: { focus: "Mute notifications." } })),
    });
    const result = await activateProtocol.execute({ protocol_name: "FOCUS" }, ctx);
    expect(result).toEqual({ ok: true, output: expect.stringContaining("Mute notifications.") });
  });

  it("fails when the protocol does not exist", async () => {
    const result = await activateProtocol.execute({ protocol_name: "focus" }, testContext());
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
  });
});

describe("user_profile", () => {
  it("saves a value after confirmation and returns it on get", async () => {
    const backend = memoryBackend();
    const { ctx, confirm } = asking({ store: createDocumentStore(backend) });
    expect(await userProfile.execute({ action: "get" }, ctx)).toEqual({
      ok: true,
      output: "The user profile is empty.",
    });
    expect(
      await userProfile.execute({ action: "set", key: "timezone", value: "America/Lima" }, ctx),
    ).toEqual(notDoneYet);
    expect(backend.documents.profile).toBeUndefined();
    await confirm();
    expect(backend.documents.profile).toEqual({ timezone: "America/Lima" });
    expect(await userProfile.execute({ action: "get" }, ctx)).toEqual({
      ok: true,
      output: "timezone: America/Lima",
    });
  });

  it("rejects an unknown action", async () => {
    const result = await userProfile.execute({ action: "delete_all" }, testContext());
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
  });
});

describe("goals", () => {
  it("adds a goal after confirmation, and it can then be updated by id", async () => {
    const backend = memoryBackend();
    const { ctx, asked, confirm } = asking({ store: createDocumentStore(backend) });
    const added = await goals.execute(
      { action: "add", title: "Run 5 km", steps: ["Plan route"] },
      ctx,
    );
    expect(added).toEqual(notDoneYet);
    expect(backend.documents.goals).toBeUndefined();
    expect(asked[0]?.detail).toBe("Run 5 km\nSteps:\n- Plan route");
    await confirm();
    const current = await goals.execute({ action: "list" }, ctx);
    const id = /goal_id (\S+)\]/.exec(current.ok ? current.output : "")?.[1];
    expect(id).toBeTruthy();

    await goals.execute({ action: "complete_step", goal_id: id, step_index: 0 }, ctx);
    const listed = await goals.execute({ action: "list" }, ctx);
    expect(listed).toEqual({ ok: true, output: expect.stringContaining("(100%") });
  });

  it("fails for an unknown goal instead of reporting success", async () => {
    const result = await goals.execute(
      { action: "progress", goal_id: "nope", progress: 10 },
      testContext(),
    );
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
  });
});

describe("reminder", () => {
  const now = () => new Date(2026, 0, 1, 12, 0); // local time

  it("sets a reminder for a future local time", async () => {
    const reminders = memoryReminders();
    const result = await reminder.execute(
      { action: "set", message: "Call the dentist", due_at: "2026-01-01T15:30" },
      testContext({ now, reminders }),
    );
    expect(result).toEqual({ ok: true, output: expect.stringContaining("Call the dentist") });
    expect(reminders.items).toHaveLength(1);
    expect(new Date(reminders.items[0]?.dueAtMs ?? 0).getHours()).toBe(15);
  });

  it("refuses a time in the past or in an unreadable format", async () => {
    const reminders = memoryReminders();
    const ctx = testContext({ now, reminders });
    expect(
      await reminder.execute({ action: "set", message: "x", due_at: "2025-12-31T10:00" }, ctx),
    ).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(
      await reminder.execute({ action: "set", message: "x", due_at: "tomorrow at 3" }, ctx),
    ).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(reminders.items).toHaveLength(0);
  });

  it("lists and cancels reminders", async () => {
    const reminders = memoryReminders();
    const ctx = testContext({ now, reminders });
    const set = await reminder.execute(
      { action: "set", message: "Stretch", due_at: "2026-01-01T13:00" },
      ctx,
    );
    const id = /reminder_id (\S+)\)/.exec(set.ok ? set.output : "")?.[1] ?? "";
    expect(await reminder.execute({ action: "cancel", reminder_id: id }, ctx)).toMatchObject({
      ok: true,
    });
    expect(await reminder.execute({ action: "cancel", reminder_id: id }, ctx)).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
    expect(await reminder.execute({ action: "list" }, ctx)).toEqual({
      ok: true,
      output: "There are no pending reminders.",
    });
  });
});

describe("save_protocol and remove_protocol", () => {
  it("saves a confirmed protocol that activate_protocol can then return", async () => {
    const backend = memoryBackend();
    const { ctx, asked, confirm } = asking({ store: createDocumentStore(backend) });
    expect(
      await saveProtocolTool.execute({ name: "Focus", instructions: "Mute notifications." }, ctx),
    ).toEqual(notDoneYet);
    expect(backend.documents.protocols).toBeUndefined();
    expect(asked[0]?.detail).toContain("Mute notifications.");
    expect(await confirm()).toBe('Protocol "focus" saved.');
    expect(await activateProtocol.execute({ protocol_name: "focus" }, ctx)).toEqual({
      ok: true,
      output: expect.stringContaining("Mute notifications."),
    });
  });

  it("deletes a protocol and reports a missing one as invalid", async () => {
    const ctx = testContext({
      store: createDocumentStore(memoryBackend({ protocols: { focus: "x" } })),
    });
    expect(await removeProtocolTool.execute({ name: "focus" }, ctx)).toEqual({
      ok: true,
      output: 'Protocol "focus" deleted.',
    });
    expect(await removeProtocolTool.execute({ name: "focus" }, ctx)).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
  });
});
