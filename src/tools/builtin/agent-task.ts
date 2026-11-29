import { InvalidInput } from "../../data/records";
import {
  addTask,
  completeTask,
  describeTasks,
  pendingTasks,
  PRIORITIES,
  removeTask,
  setTaskPriority,
  type TasksDocument,
} from "../../data/tasks";
import { oneOf, requiredText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";

const ACTIONS = ["add", "list", "complete", "remove", "set_priority"] as const;

/**
 * Replaces legacy `agent_task`, a priority queue of work for the agent. This
 * one is a task list for the user: running tools unattended would skip the
 * user's confirmation.
 */
export const agentTask: ToolDefinition = {
  name: "agent_task",
  description:
    "The user's to-do list with priorities. It only keeps tasks: nothing here runs them, so never say a task will be done automatically. For something at a time, use reminder or rules_engine. Actions: 'add' (title, optional priority and due date); 'list' returns unfinished tasks, most urgent first (include_done for all); 'complete', 'remove' and 'set_priority' take a task_id from 'add' or 'list'.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      task_id: { type: "string", description: "For complete, remove and set_priority." },
      title: { type: "string", description: "What to do. Required for add." },
      priority: { type: "string", enum: PRIORITIES, description: "Medium when not given." },
      due: { type: "string", description: "Optional due date as YYYY-MM-DD." },
      include_done: { type: "boolean", description: "For list." },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      const action = oneOf(args.action, ACTIONS);
      switch (action) {
        case "list": {
          const tasks = await ctx.store.read<TasksDocument>("tasks");
          const pending = pendingTasks(tasks);
          const done = args.include_done === true ? (tasks ?? []).filter((task) => task.done) : [];
          const lines = describeTasks([...pending, ...done]);
          return ok(lines.length ? lines.join("\n") : "There are no unfinished tasks.");
        }
        case "add": {
          const now = ctx.now().getTime();
          const id = `t${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
          const tasks = await ctx.store.update<TasksDocument>("tasks", (current) =>
            addTask(
              current,
              { title: args.title, priority: args.priority, due: args.due },
              id,
              now,
            ),
          );
          const added = tasks.filter((task) => task.id === id);
          return ok(`Added to the list:\n${describeTasks(added).join("\n")}`);
        }
        case "complete":
        case "remove":
        case "set_priority": {
          const id = requiredText(args, "task_id", 60);
          if (action === "set_priority" && !args.priority) {
            throw new InvalidInput("priority is required.");
          }
          await ctx.store.update<TasksDocument>("tasks", (current) => {
            if (action === "complete") return completeTask(current, id);
            if (action === "remove") return removeTask(current, id);
            return setTaskPriority(current, id, args.priority);
          });
          const outcome = { complete: "marked done", remove: "removed", set_priority: "updated" };
          return ok(`Task ${id} ${outcome[action]}.`);
        }
      }
    } catch (error) {
      return failureFrom(error);
    }
  },
};
