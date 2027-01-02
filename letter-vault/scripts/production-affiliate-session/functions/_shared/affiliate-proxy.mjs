/**
 * Production adapter for the affiliate session routes.
 * The browser talks to becoming366.com. This module talks to the production Worker.
 * It is not deployed by the public site build.
 */

export const PRODUCTION_HOSTS = new Set(["becoming366.com", "www.becoming366.com"]);
export const PRODUCTION_ORIGIN = "https://letter-vault-api-production.kastelancic-anita.workers.dev";
export const SESSION_COOKIE = "__Host-lv_affiliate_session";
export const SESSION_MAX_AGE = 43200;

const PROXY_METHODS = {
  "/v1/affiliates/login/request": "POST",
  "/v1/affiliates/login/consume": "GET",
  "/v1/affiliates/me": "GET",
  "/v1/affiliates/terms": "POST",
};

const NO_STORE = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, private",
};

function json(body, status, setCookie) {
  const headers = new Headers(NO_STORE);
  if (setCookie) headers.set("set-cookie", setCookie);
  return new Response(JSON.stringify(body), { status, headers });
}

function sessionCookie(token, maxAge) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

function clearCookie() {
  return sessionCookie("", 0);
}

export function isProductionHost(hostname) {
  return PRODUCTION_HOSTS.has(hostname);
}

export function isSafeSessionToken(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(value);
}

export function readSessionCookie(header) {
  if (!header) return "";
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    const name = part.slice(0, separator).trim();
    if (name !== SESSION_COOKIE) continue;
    return part.slice(separator + 1).trim();
  }
  return "";
}

function knownError(value) {
  if (value === "affiliate_login_invalid" || value === "affiliate_unauthorized" || value === "not_found") {
    return value;
  }
  return "not_found";
}

export async function handleAffiliateLogout(request, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (!isProductionHost(url.hostname) || url.pathname !== "/v1/affiliates/logout" || request.method !== "POST") {
    return json({ error: "not_found" }, 404);
  }
  const token = readSessionCookie(request.headers.get("cookie"));
  if (isSafeSessionToken(token)) {
    const upstream = await fetchImpl(`${PRODUCTION_ORIGIN}/v1/affiliates/logout`, {
      method: "POST",
      headers: { accept: "application/json", authorization: `Bearer ${token}` },
    });
    const text = await upstream.text();
    if (upstream.status !== 200 || text.includes(token)) {
      return json({ error: "affiliate_unauthorized" }, 401, clearCookie());
    }
  }
  return json({ ok: true }, 200, clearCookie());
}

export async function handleAffiliateProxy(request, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (!isProductionHost(url.hostname)) return json({ error: "not_found" }, 404);
  const method = PROXY_METHODS[url.pathname];
  if (!method || request.method !== method) return json({ error: "not_found" }, 404);

  if (url.pathname === "/v1/affiliates/terms") {
    const token = readSessionCookie(request.headers.get("cookie"));
    if (!isSafeSessionToken(token)) return json({ error: "affiliate_login_required" }, 401);
    const upstream = await fetchImpl(`${PRODUCTION_ORIGIN}/v1/affiliates/terms`, {
      method: "POST",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: await request.text(),
    });
    const text = await upstream.text();
    if (text.includes(token)) return json({ error: "affiliate_unauthorized" }, 401);
    return new Response(text, { status: upstream.status, headers: NO_STORE });
  }

  if (url.pathname === "/v1/affiliates/me") {
    const token = readSessionCookie(request.headers.get("cookie"));
    if (!isSafeSessionToken(token)) return json({ error: "affiliate_login_required" }, 401);
    const upstream = await fetchImpl(`${PRODUCTION_ORIGIN}/v1/affiliates/me`, {
      method: "GET",
      headers: { accept: "application/json", authorization: `Bearer ${token}` },
    });
    const text = await upstream.text();
    if (upstream.status !== 200 || text.includes(token)) {
      return json({ error: "affiliate_unauthorized" }, 401, clearCookie());
    }
    return new Response(text, { status: 200, headers: NO_STORE });
  }

  if (url.pathname === "/v1/affiliates/login/consume") {
    const oneTime = url.searchParams.get("token")?.trim() ?? "";
    const upstreamUrl = new URL("/v1/affiliates/login/consume", PRODUCTION_ORIGIN);
    if (oneTime) upstreamUrl.searchParams.set("token", oneTime);
    const upstream = await fetchImpl(upstreamUrl.toString(), {
      method: "GET",
      headers: { accept: "application/json" },
    });
    let payload = {};
    try {
      payload = await upstream.json();
    } catch {
      payload = {};
    }
    const sessionToken = payload.session_token;
    if (upstream.status === 200 && isSafeSessionToken(sessionToken)) {
      return json({ ok: true }, 200, sessionCookie(sessionToken, SESSION_MAX_AGE));
    }
    return json({ error: knownError(payload.error) }, upstream.status === 200 ? 502 : upstream.status);
  }

  const upstream = await fetchImpl(`${PRODUCTION_ORIGIN}/v1/affiliates/login/request`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: await request.text(),
  });
  let payload = {};
  try {
    payload = await upstream.json();
  } catch {
    payload = {};
  }
  if (payload.session_token !== undefined) delete payload.session_token;
  return json(payload.ok === true ? { ok: true } : { error: knownError(payload.error) }, upstream.status);
}
