/**
 * Helpers for turning a catalog agent's `config_schema` into a live config
 * object. Kept separate from AgentConfigForm.tsx so the component file only
 * exports components (react-refresh rule).
 */
import type { ConfigSchema } from "@/lib/api/admin-v2";

type ConfigValue = Record<string, unknown>;

/** What an agent is set up with before its owner changes anything: each
 *  field's default, or the empty value of its kind. */
export function initFromSchema(schema: ConfigSchema | undefined): ConfigValue {
  const out: ConfigValue = {};
  if (!schema) return out;
  for (const [key, field] of Object.entries(schema)) {
    if (field.default !== undefined) out[key] = field.default;
    else if (field.type === "services" || field.type === "stylists") out[key] = [];
    else if (field.type === "hours") out[key] = {};
    else if (field.type === "boolean") out[key] = false;
    else out[key] = 0;
  }
  return out;
}

/** Whether an agent is made for this kind of business. One made for any kind
 *  fits all, and a business of no known kind is shown everything. */
export function fits(agent: { vertical: string }, kind: string): boolean {
  return !kind || agent.vertical.split(",").some((v) => v.trim() === "any" || v.trim() === kind);
}
