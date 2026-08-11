/**
 * Helpers for turning a catalog agent's `config_schema` into a live config
 * object. Kept separate from AgentConfigForm.tsx so the component file only
 * exports components (react-refresh rule).
 */
import type { ConfigSchema } from "@/lib/api/admin-v2";

type ConfigValue = Record<string, unknown>;

/** Seed a config object from schema defaults (used at install time). */
export function initFromSchema(schema: ConfigSchema | undefined): ConfigValue {
  const out: ConfigValue = {};
  if (!schema) return out;
  for (const [key, field] of Object.entries(schema)) {
    if (field.default !== undefined) out[key] = field.default;
    else if (field.type === "list") out[key] = [];
    else if (field.type === "time-range") out[key] = {};
    else if (field.type === "number") out[key] = 0;
    else if (field.type === "boolean") out[key] = false;
    else out[key] = "";
  }
  return out;
}
