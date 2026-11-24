export const AFFILIATE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const CODE = /^[a-z0-9]{4,32}$/;

export function normalizeAffiliateCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toLowerCase();
  return CODE.test(code) ? code : null;
}

export function referralChoiceEffect(choice: unknown): "store" | "skip" {
  return choice === "accept" ? "store" : "skip";
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const pad = (4 - (value.length % 4)) % 4;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function issueAttributionToken(
  secret: string,
  code: string,
  nowMs: number,
): Promise<string | null> {
  const normalized = normalizeAffiliateCode(code);
  if (!secret || !normalized) return null;
  const payload = JSON.stringify({ v: 1, code: normalized, iat: nowMs });
  const payloadPart = bytesToBase64Url(new TextEncoder().encode(payload));
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(payloadPart)),
  );
  return `${payloadPart}.${bytesToBase64Url(signature)}`;
}

export async function readAttributionToken(
  secret: string,
  token: string,
  nowMs: number,
): Promise<string | null> {
  if (!secret || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const payloadBytes = base64UrlToBytes(parts[0]);
  const signature = base64UrlToBytes(parts[1]);
  if (!payloadBytes || !signature) return null;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    signature,
    new TextEncoder().encode(parts[0]),
  );
  if (!valid) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as {
      v?: unknown;
      code?: unknown;
      iat?: unknown;
    };
    const code = normalizeAffiliateCode(payload.code);
    if (payload.v !== 1 || !code || typeof payload.iat !== "number") return null;
    if (payload.iat > nowMs || nowMs - payload.iat > AFFILIATE_WINDOW_MS) return null;
    return code;
  } catch {
    return null;
  }
}

export function readAffiliateTokenFromBody(body: unknown): string | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const value = (body as Record<string, unknown>).affiliate_token;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
