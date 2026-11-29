import { requiredText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, fail, ok } from "../types";

const MAX_MESSAGE_CHARS = 1_000;

/** Redesign of legacy `whatsapp`: the app's URL scheme plus a key press. */
export const whatsapp: ToolDefinition = {
  name: "whatsapp",
  description:
    "Sends a WhatsApp message from the WhatsApp app on this computer to a phone number with country code. The user sees the number and the text and must allow it. Never guess a phone number: ask for it, or use one the user saved.",
  parameters: {
    type: "object",
    properties: {
      phone: { type: "string", description: "With country code, for example +51999888777." },
      message: { type: "string" },
    },
    required: ["phone", "message"],
  },
  platforms: ["macos"],
  requires: ["mouse_keyboard"],
  async execute(args, ctx) {
    try {
      const phone = requiredText(args, "phone", 30);
      const message = requiredText(args, "message", MAX_MESSAGE_CHARS);
      if (!(await ctx.computer.whatsapp(phone, message))) {
        return fail(
          "failed",
          "WhatsApp did not come to the front, so the message was NOT sent. A draft may be open; the user can check and send it.",
        );
      }
      return ok(
        "Pressed Return in WhatsApp to send the message. Delivery cannot be checked, so the user should look at the chat.",
      );
    } catch (error) {
      return failureFrom(error);
    }
  },
};
