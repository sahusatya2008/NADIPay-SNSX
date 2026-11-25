import { createHash } from "node:crypto";

/**
 * Deterministic JSON. Field order must never change the bytes that are signed
 * or hashed — this is the foundation of every signature in Nadi.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(",")}}`;
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function shortHash(data: string | Buffer, bytes = 16): string {
  return sha256(data).slice(0, bytes * 2);
}
