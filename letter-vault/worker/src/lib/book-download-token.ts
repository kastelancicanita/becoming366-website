import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { BOOK_DOWNLOAD_TTL_SECONDS, BOOK_PRODUCT_ID } from "./book-product";

export type BookDownloadClaims = {
  sessionId: string;
  expiresAt: number;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

async function hmacKey(secret: string, usages: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

/**
 * Test mode can sign with the existing sandbox secret when a dedicated secret is not set.
 * Production never falls back, and production checkout does not issue book links.
 */
export function bookDownloadSecret(env: Env): string | null {
  const dedicated = env.BOOK_DOWNLOAD_SECRET?.trim() ?? "";
  if (dedicated) return dedicated;
  if (getVaultEnvironment(env) === "production") return null;
  const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (key.startsWith("sk_test_") || key.startsWith("rk_test_")) {
    return `book-download:${key}`;
  }
  return null;
}

export function bookDownloadExpiry(sessionCreatedUnix: number): number {
  return sessionCreatedUnix + BOOK_DOWNLOAD_TTL_SECONDS;
}

export async function signBookDownloadToken(
  secret: string,
  claims: BookDownloadClaims,
): Promise<string> {
  const payload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        v: 1,
        product: BOOK_PRODUCT_ID,
        sid: claims.sessionId,
        exp: claims.expiresAt,
      }),
    ),
  );
  const key = await hmacKey(secret, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${payload}.${bytesToBase64Url(signature)}`;
}

export type ShopDownloadClaims = {
  sessionId: string;
  expiresAt: number;
  productId: string;
  fileKey: string;
};

export async function signShopDownloadToken(
  secret: string,
  claims: ShopDownloadClaims,
): Promise<string> {
  const payload = bytesToBase64Url(
    new TextEncoder().encode(
      JSON.stringify({
        v: 2,
        product: claims.productId,
        sid: claims.sessionId,
        exp: claims.expiresAt,
        file: claims.fileKey,
      }),
    ),
  );
  const key = await hmacKey(secret, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${payload}.${bytesToBase64Url(signature)}`;
}

export async function verifyShopDownloadToken(
  secret: string,
  token: string,
  nowUnix: number,
  mode: "test" | "live" = "test",
): Promise<ShopDownloadClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const signature = base64UrlToBytes(parts[1]);
  const payloadBytes = base64UrlToBytes(parts[0]);
  if (!signature || !payloadBytes) return null;

  const key = await hmacKey(secret, ["verify"]);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    new TextEncoder().encode(parts[0]),
  );
  if (!valid) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (parsed == null || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (record.v !== 2) return null;
  if (typeof record.product !== "string" || !/^[a-z0-9]+(?:_[a-z0-9]+)*$/.test(record.product)) return null;
  if (typeof record.file !== "string" || record.file.includes("..") || record.file.startsWith("/")) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,240}$/.test(record.file)) return null;
  const prefix = mode === "live" ? "cs_live_" : "cs_test_";
  if (typeof record.sid !== "string" || !new RegExp(`^${prefix}[A-Za-z0-9]+$`).test(record.sid)) return null;
  if (typeof record.exp !== "number" || !Number.isSafeInteger(record.exp)) return null;
  if (record.exp <= nowUnix) return null;
  return {
    sessionId: record.sid,
    expiresAt: record.exp,
    productId: record.product,
    fileKey: record.file,
  };
}

export async function verifyBookDownloadToken(
  secret: string,
  token: string,
  nowUnix: number,
  mode: "test" | "live" = "test",
): Promise<BookDownloadClaims | null> {
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const signature = base64UrlToBytes(parts[1]);
  const payloadBytes = base64UrlToBytes(parts[0]);
  if (!signature || !payloadBytes) return null;

  const key = await hmacKey(secret, ["verify"]);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signature,
    new TextEncoder().encode(parts[0]),
  );
  if (!valid) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (parsed == null || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (record.v !== 1 || record.product !== BOOK_PRODUCT_ID) return null;
  const prefix = mode === "live" ? "cs_live_" : "cs_test_";
  if (typeof record.sid !== "string" || !new RegExp(`^${prefix}[A-Za-z0-9]+$`).test(record.sid)) return null;
  if (typeof record.exp !== "number" || !Number.isSafeInteger(record.exp)) return null;
  if (record.exp <= nowUnix) return null;
  return { sessionId: record.sid, expiresAt: record.exp };
}
