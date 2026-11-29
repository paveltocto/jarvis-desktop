/** Reading the parameter schema the model proposes for a saved tool. */
import { InvalidInput } from "../data/records";
import { jsonObject } from "./args";
import type { UserToolParameters } from "./types";

/**
 * Only fills in what the model may leave out. Rust checks the rest and refuses
 * anything outside the schema subset it can show the user.
 */
export function parseParameters(args: Record<string, unknown>): UserToolParameters | null {
  const schema = jsonObject(args, "parameters_json");
  if (!schema) return null;
  const parsed = { type: "object", properties: {}, required: [], ...schema };
  if (!Array.isArray(parsed.required)) {
    throw new InvalidInput("parameters_json.required must be a list of parameter names.");
  }
  return parsed as UserToolParameters;
}
