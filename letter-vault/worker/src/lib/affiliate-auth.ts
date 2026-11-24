export const AFFILIATE_LOGIN_TTL_MINUTES = 15;
const LOGIN_TTL_MS = AFFILIATE_LOGIN_TTL_MINUTES * 60 * 1000;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function newSecretToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function loginExpiry(nowMs: number): number {
  return nowMs + LOGIN_TTL_MS;
}

export function sessionExpiry(nowMs: number): number {
  return nowMs + SESSION_TTL_MS;
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization")?.trim() ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token === "" ? null : token;
}
