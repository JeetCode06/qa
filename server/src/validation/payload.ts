/** Reads a property from an untrusted payload, returning undefined if it is not an object. */
export function getField(payload: unknown, key: string): unknown {
  return typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>)[key] : undefined;
}
