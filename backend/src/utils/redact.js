const SENSITIVE_KEY_PATTERN =
  /password|token|secret|authorization|cookie|apikey|card|cvv|otp/i;
const PASSENGER_KEYS = new Set(["firstname", "lastname", "age", "gender"]);
const MASK = "[REDACTED]";
const MAX_DEPTH = 8;

function walk(value, depth) {
  if (value === null || typeof value !== "object") return value;
  if (depth >= MAX_DEPTH) return "[TRUNCATED]";
  if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1));

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key) || PASSENGER_KEYS.has(key.toLowerCase())) {
      out[key] = MASK;
    } else {
      out[key] = walk(val, depth + 1);
    }
  }
  return out;
}

export function redact(value) {
  if (value === undefined) return undefined;
  try {
    // JSON round-trip: makes a deep COPY (the original is never changed)
    // and turns Dates / Prisma Decimals into plain JSON values.
    return walk(JSON.parse(JSON.stringify(value)), 0);
  } catch {
    return "[UNSERIALIZABLE]";
  }
}