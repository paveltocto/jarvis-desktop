/**
 * Pure logic for the task list. Tasks are only a list for the user: nothing
 * runs them. Things that happen at a time are reminders or rules.
 */
import { InvalidInput } from "./records";

export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface Task {
  id: string;
  title: string;
  priority: Priority;
  /** ISO date (`YYYY-MM-DD`) or `null`. */
  due: string | null;
  done: boolean;
  createdAtMs: number;
}

export type TasksDocument = Task[];

export const MAX_TASKS = 100;
const MAX_TITLE_CHARS = 200;

function parseTitle(value: unknown): string {
  const title = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (!title) throw new InvalidInput("title must be a non-empty string.");
  if (title.length > MAX_TITLE_CHARS) {
    throw new InvalidInput(`title must be at most ${MAX_TITLE_CHARS} characters.`);
  }
  return title;
}

export function parsePriority(value: unknown): Priority {
  if (PRIORITIES.includes(value as Priority)) return value as Priority;
  throw new InvalidInput(`priority must be one of: ${PRIORITIES.join(", ")}.`);
}

function parseDue(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim() : "";
  const date = new Date(`${text}T00:00:00Z`);
  // Rejects dates that do not exist, which `Date` would move to another day.
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(text) ||
    Number.isNaN(date.getTime()) ||
    !date.toISOString().startsWith(text)
  ) {
    throw new InvalidInput("due must be a date in YYYY-MM-DD format.");
  }
  return text;
}

function findTask(tasks: TasksDocument, id: unknown): Task {
  const task = tasks.find((item) => item.id === id);
  if (!task) throw new InvalidInput(`No task with id "${String(id)}".`);
  return task;
}

export interface NewTask {
  title: unknown;
  priority?: unknown;
  due?: unknown;
}

export function addTask(
  tasks: TasksDocument | null,
  input: NewTask,
  id: string,
  nowMs: number,
): TasksDocument {
  const task: Task = {
    id,
    title: parseTitle(input.title),
    priority:
      input.priority === undefined || input.priority === ""
        ? "medium"
        : parsePriority(input.priority),
    due: parseDue(input.due),
    done: false,
    createdAtMs: nowMs,
  };
  let current = tasks ?? [];
  if (current.length >= MAX_TASKS) {
    const oldestDone = current.find((item) => item.done);
    if (!oldestDone) {
      throw new InvalidInput(`There are already ${MAX_TASKS} tasks. Complete or remove some.`);
    }
    current = current.filter((item) => item.id !== oldestDone.id);
  }
  return [...current, task];
}

function change(tasks: TasksDocument | null, id: unknown, update: Partial<Task>): TasksDocument {
  const current = tasks ?? [];
  const target = findTask(current, id);
  return current.map((item) => (item.id === target.id ? { ...item, ...update } : item));
}

export function completeTask(tasks: TasksDocument | null, id: unknown): TasksDocument {
  return change(tasks, id, { done: true });
}

export function setTaskPriority(
  tasks: TasksDocument | null,
  id: unknown,
  priority: unknown,
): TasksDocument {
  return change(tasks, id, { priority: parsePriority(priority) });
}

export function removeTask(tasks: TasksDocument | null, id: unknown): TasksDocument {
  const current = tasks ?? [];
  const target = findTask(current, id);
  return current.filter((item) => item.id !== target.id);
}

/** Unfinished tasks: by priority, then earliest due date (none last), then oldest. */
export function pendingTasks(tasks: TasksDocument | null): Task[] {
  return (tasks ?? [])
    .filter((task) => !task.done)
    .sort(
      (a, b) =>
        PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
        (a.due ?? "9999-99-99").localeCompare(b.due ?? "9999-99-99") ||
        a.createdAtMs - b.createdAtMs,
    );
}

/** One line per task, with its id so the model can refer to it. */
export function describeTasks(tasks: Task[]): string[] {
  return tasks.map((task) => {
    const due = task.due ? `, due ${task.due}` : "";
    const done = task.done ? ", done" : "";
    return `- ${task.title} [task_id ${task.id}] (${task.priority} priority${due}${done})`;
  });
}
