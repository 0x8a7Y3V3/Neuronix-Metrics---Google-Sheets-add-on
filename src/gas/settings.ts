// The API key lives in the current user's own add-on storage. It is never
// written to the spreadsheet, logged or sent back to the sidebar.
import { DEFAULT_LIMITS, type Runtime } from "../core";

const KEY_PROPERTY = "neuronix.apiKey";
const FORMULAS_PROPERTY = "neuronix.formulas";

export class UserError extends Error {}

export function getApiKey(): string | null {
  return PropertiesService.getUserProperties().getProperty(KEY_PROPERTY);
}

export function setApiKey(key: string): void {
  PropertiesService.getUserProperties().setProperty(KEY_PROPERTY, key);
}

export function clearApiKey(): void {
  PropertiesService.getUserProperties().deleteProperty(KEY_PROPERTY);
}

/** Cell formulas spend the owner's units, so they are off until the owner turns them on. */
export function formulasEnabled(): boolean {
  return PropertiesService.getUserProperties().getProperty(FORMULAS_PROPERTY) === "on";
}

export function setFormulasEnabled(on: boolean): void {
  const props = PropertiesService.getUserProperties();
  if (on) props.setProperty(FORMULAS_PROPERTY, "on");
  else props.deleteProperty(FORMULAS_PROPERTY);
}

export function normalizeKey(input: unknown): string {
  const key = typeof input === "string" ? input.trim() : "";
  if (key.length < 8 || key.length > 256 || !/^[\x21-\x7e]+$/.test(key)) {
    throw new UserError("That does not look like an API key. Paste the whole key, with no spaces.");
  }
  return key;
}

export function runtimeFor(key: string): Runtime {
  return {
    client: {
      origin: __NEURONIX_CONFIG__.apiOrigin,
      basePath: __NEURONIX_CONFIG__.apiBasePath,
      authHeader: __NEURONIX_CONFIG__.authHeader,
      authScheme: __NEURONIX_CONFIG__.authScheme,
    },
    key,
    limits: DEFAULT_LIMITS,
  };
}

export function requireRuntime(): Runtime {
  const key = getApiKey();
  if (!key) throw new UserError("Connect your Neuronix API key in Settings first.");
  return runtimeFor(key);
}
