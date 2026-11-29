import type { GoalsDocument } from "../../data/records";
import {
  addGoal,
  completeGoalStep,
  describeGoals,
  InvalidInput,
  removeGoal,
  setGoalProgress,
} from "../../data/records";
import { reviewable } from "../../data/review";
import { askUser } from "../approval";
import type { ToolContext, ToolDefinition, ToolResult } from "../types";
import { failureFrom, ok } from "../types";

/** Ported from legacy `goals` (actions/goals.py). */
export const goals: ToolDefinition = {
  name: "goals",
  description:
    "Tracks the user's goals with optional deadline and steps. Actions: 'list' shows goals; 'add' creates one (title, optional deadline and steps) after the user confirms in the JARVIS window; 'progress' sets a percentage; 'complete_step' marks one step done; 'remove' deletes a goal. Use the goal_id returned by 'list' for the other actions.",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["list", "add", "progress", "complete_step", "remove"],
        description: "What to do.",
      },
      goal_id: { type: "string", description: "Goal id, required except for list and add." },
      title: { type: "string", description: "Goal title. Required for add." },
      deadline: { type: "string", description: "Optional deadline as YYYY-MM-DD." },
      steps: { type: "array", items: { type: "string" }, description: "Optional steps for add." },
      progress: { type: "integer", description: "Percentage from 0 to 100, for progress." },
      step_index: {
        type: "integer",
        description: "Zero-based index of the step, for complete_step.",
      },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      switch (args.action) {
        case "list": {
          const current = await ctx.store.read<GoalsDocument>("goals");
          const lines = describeGoals(current);
          return ok(lines.length > 0 ? lines.join("\n") : "There are no goals yet.");
        }
        case "add":
          return await askToAdd(args, ctx);
        case "progress":
          await ctx.store.update<GoalsDocument>("goals", (current) =>
            setGoalProgress(current, args.goal_id, args.progress),
          );
          return ok(`Goal ${String(args.goal_id)} set to ${String(args.progress)}%.`);
        case "complete_step":
          await ctx.store.update<GoalsDocument>("goals", (current) =>
            completeGoalStep(current, args.goal_id, args.step_index),
          );
          return ok(`Step ${String(args.step_index)} of goal ${String(args.goal_id)} is done.`);
        case "remove":
          await ctx.store.update<GoalsDocument>("goals", (current) =>
            removeGoal(current, args.goal_id),
          );
          return ok(`Removed goal ${String(args.goal_id)}.`);
        default:
          return failureFrom(
            new InvalidInput(
              'action must be "list", "add", "progress", "complete_step" or "remove".',
            ),
          );
      }
    } catch (error) {
      return failureFrom(error);
    }
  },
};

async function askToAdd(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const [goal] = addGoal(
    null,
    { title: args.title, deadline: args.deadline, steps: args.steps },
    newGoalId(ctx.now()),
  );
  if (!goal) throw new InvalidInput("The goal could not be created.");
  const title = reviewable(goal.title, "title");
  const steps = goal.steps.map((step) => `- ${reviewable(step.text, "each step")}`);
  const detail = [
    title,
    ...(goal.deadline ? [`Deadline: ${goal.deadline}`] : []),
    ...(steps.length ? ["Steps:", ...steps] : []),
  ].join("\n");
  return askUser(ctx, {
    title: "Add this goal?",
    detail,
    confirmLabel: "Add goal",
    run: async () => {
      await ctx.store.update<GoalsDocument>("goals", (current) => [...(current ?? []), goal]);
      return `Added the goal "${title}".`;
    },
  });
}

function newGoalId(now: Date): string {
  return `g${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
