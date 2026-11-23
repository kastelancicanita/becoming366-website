/** Visual designs a buyer can seal onto one letter. Null is only for older letters. */
export const LETTER_DESIGN_KEYS = [
  "timeless",
  "minimal",
  "romantic",
  "midnight",
] as const;

export type LetterDesignKey = (typeof LETTER_DESIGN_KEYS)[number];

export function isLetterDesignKey(value: unknown): value is LetterDesignKey {
  return (
    typeof value === "string" &&
    (LETTER_DESIGN_KEYS as readonly string[]).includes(value)
  );
}

/**
 * Accepts only the four design keys. Blank means this seal did not choose a
 * design, so the letter keeps the original delivery template. Any other value
 * is rejected instead of being stored.
 */
export function parseLetterDesignKey(
  value: unknown,
): { ok: true; key: LetterDesignKey | null } | { ok: false } {
  if (value == null) return { ok: true, key: null };
  if (typeof value !== "string") return { ok: false };
  const key = value.trim().toLowerCase();
  if (!key) return { ok: true, key: null };
  if (isLetterDesignKey(key)) return { ok: true, key };
  return { ok: false };
}
