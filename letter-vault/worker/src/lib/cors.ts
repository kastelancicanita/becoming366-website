const ALLOWED_ORIGINS = [
  "https://becoming366.com",
  "https://www.becoming366.com",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
  "null",
];

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get("Origin") ?? "";
  const allowed =
    ALLOWED_ORIGINS.includes(origin) ||
    origin.endsWith(".pages.dev") ||
    origin.includes("becoming366");

  return {
    "Access-Control-Allow-Origin": allowed ? origin || "*" : "https://becoming366.com",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, X-Letter-Vault-Session, X-Letter-Vault-Management-Session",
    "Access-Control-Max-Age": "86400",
  };
}

export function withCors(response: Response, request: Request): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(corsHeaders(request))) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function handleCorsPreflight(request: Request): Response | null {
  if (request.method !== "OPTIONS") return null;
  return new Response(null, { status: 204, headers: corsHeaders(request) });
}

/** Browser calls from the staging preview or the production site. This does not authorize the request. */
export const AFFILIATE_ADMIN_PREVIEW_ORIGIN =
  "https://letter-vault-phase7-preview.becoming366-website.pages.dev";

const AFFILIATE_ADMIN_PRODUCTION_ORIGINS = new Set([
  "https://becoming366.com",
  "https://www.becoming366.com",
]);

export function affiliateAdminCorsHeaders(request: Request): Record<string, string> | null {
  const origin = request.headers.get("Origin");
  if (origin !== AFFILIATE_ADMIN_PREVIEW_ORIGIN && !AFFILIATE_ADMIN_PRODUCTION_ORIGINS.has(origin ?? "")) {
    return null;
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/** Partner login and dashboard calls from the same staging preview. This does not authorize the request. */
export const AFFILIATE_PARTNER_PREVIEW_ORIGIN = AFFILIATE_ADMIN_PREVIEW_ORIGIN;

export function affiliatePartnerCorsHeaders(request: Request): Record<string, string> | null {
  const origin = request.headers.get("Origin");
  if (origin !== AFFILIATE_PARTNER_PREVIEW_ORIGIN) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}
