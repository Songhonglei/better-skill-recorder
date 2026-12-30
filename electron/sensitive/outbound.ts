import { maskValue, resolveOverlaps, scanStructuredPii } from "../../common/sensitive";
import { scanSecrets } from "./secrets";

// Check the actual outgoing content, including edits and builder tools. JSON
// values are decoded first so escaping cannot split a match or break the JSON.
export async function protectOutbound(text: string): Promise<string> {
  const cache = new Map<string, string>();
  async function mask(value: string): Promise<string> {
    const original = value;
    const cached = cache.get(original);
    if (cached !== undefined) return cached;
    const hits = resolveOverlaps([...await scanSecrets(value, true), ...scanStructuredPii(value)]);
    for (const hit of hits.sort((a, b) => b.start - a.start)) {
      value = value.slice(0, hit.start) + maskValue(hit.value) + value.slice(hit.end);
    }
    cache.set(original, value);
    return value;
  }
  async function visit(value: unknown): Promise<unknown> {
    if (typeof value === "string") return mask(value);
    if (value && typeof value === "object") {
      const obj = value as Record<string, unknown>;
      for (const key of Object.keys(obj)) obj[key] = await visit(obj[key]);
    }
    return value;
  }
  if (/^\s*[\[{]/.test(text)) {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return mask(text); }
    return JSON.stringify(await visit(parsed));
  }
  return mask(text);
}
