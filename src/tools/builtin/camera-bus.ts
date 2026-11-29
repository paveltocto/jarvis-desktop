import { askUser } from "../approval";
import { oneOf, optionalText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";

const ACTIONS = ["status", "start", "stop", "look", "gestures_on", "gestures_off"] as const;

/** Ported from legacy `camera_bus`, with hand gestures. */
export const cameraBus: ToolDefinition = {
  name: "camera_bus",
  description:
    "Uses the computer's camera. start and gestures_on ask the user first. look answers a question about what the camera sees now (the picture is sent to Google) and needs the camera on. Gestures are read on this computer while the window is visible: two fingers up starts a conversation, an open palm ends it, a closed fist mutes the microphone.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      question: { type: "string", description: "For look." },
    },
    required: ["action"],
  },
  platforms: ["macos"],
  async execute(args, ctx) {
    try {
      const camera = ctx.vision.camera;
      const action = oneOf(args.action, ACTIONS);
      switch (action) {
        case "status": {
          const { on, gestures } = camera.status();
          return ok(`The camera is ${on ? "on" : "off"}; gestures are ${gestures ? "on" : "off"}.`);
        }
        case "start":
        case "gestures_on": {
          const gestures = action === "gestures_on";
          const status = camera.status();
          if (status.on && (!gestures || status.gestures)) return ok("It is already on.");
          return await askUser(ctx, {
            title: gestures ? "Turn on hand gestures?" : "Turn on the camera?",
            detail: gestures
              ? "The camera stays on and JARVIS reads your hand gestures on this Mac. Two fingers up: start talking. Open palm: stop. Closed fist: mute."
              : "The camera stays on, with its picture in the JARVIS window, until you stop it. A picture is sent to Google only when you ask about what it sees.",
            confirmLabel: "Turn on",
            run: async () => {
              await camera.start({ gestures });
              return gestures ? "Hand gestures are on." : "The camera is on.";
            },
          });
        }
        case "stop":
          await camera.stop();
          return ok("The camera is off.");
        case "gestures_off":
          camera.stopGestures();
          return ok("Gestures are off. The camera is unchanged.");
        case "look": {
          const picture = await camera.frame();
          const question = optionalText(args, "question") || "Describe what you see.";
          return ok(await ctx.vision.describe(picture, question));
        }
      }
    } catch (error) {
      return failureFrom(error);
    }
  },
};
