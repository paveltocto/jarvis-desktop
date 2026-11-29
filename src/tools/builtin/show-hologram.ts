import { InvalidInput } from "../../data/records";
import { oneOf, requiredText } from "../args";
import type { ToolDefinition } from "../types";
import { failureFrom, ok } from "../types";

const ACTIONS = ["show", "open_url", "close"] as const;
/** Mirrors `hologram::MAX_BYTES`. */
const MAX_HTML_BYTES = 50 * 1024;

function webAddress(value: string): string {
  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {
    // Reported below.
  }
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new InvalidInput("url must be a full http or https address.");
  }
  return url.href;
}

/** Ported from legacy `show_hologram`, which loaded any HTML or address in an overlay. */
export const showHologram: ToolDefinition = {
  name: "show_hologram",
  description:
    "Shows something visual in a separate window, such as a table, a card or a simple chart. Action 'show' takes html: static HTML with CSS and inline SVG, at most 50 KB. Scripts, links, forms and anything loaded from the network are removed; images must be data URIs. It replaces what the window shows. 'close' closes it. 'open_url' opens a web page in the user's browser, never in the window.",
  parameters: {
    type: "object",
    properties: {
      action: { type: "string", enum: ACTIONS },
      html: { type: "string", description: "For show." },
      url: { type: "string", description: "For open_url." },
    },
    required: ["action"],
  },
  platforms: ["macos", "windows", "linux", "other"],
  async execute(args, ctx) {
    try {
      switch (oneOf(args.action, ACTIONS)) {
        case "show": {
          const html = requiredText(args, "html", MAX_HTML_BYTES);
          if (new TextEncoder().encode(html).length > MAX_HTML_BYTES) {
            throw new InvalidInput("html must be at most 50 KB.");
          }
          await ctx.hologram.show(html);
          return ok("The window is open with the content. You cannot see how it looks.");
        }
        case "open_url": {
          const url = webAddress(requiredText(args, "url", 2_000));
          await ctx.web.openUrl(url);
          return ok(`Opened ${url} in the user's browser.`);
        }
        case "close":
          await ctx.hologram.close();
          return ok("The window is closed.");
      }
    } catch (error) {
      return failureFrom(error);
    }
  },
};
