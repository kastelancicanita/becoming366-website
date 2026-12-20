import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shouldExcludePagesPath } from "../../../scripts/pages-public-build.mjs";
import { DRAFT_SOURCE } from "../../scripts/preview-affiliate-session/functions/affiliate/draft-source.mjs";
import { onRequest as serveDraftTerms } from "../../scripts/preview-affiliate-session/functions/affiliate/terms-draft.js";
import {
  handleAffiliateLogout,
  handleAffiliateProxy,
  PREVIEW_HOST,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  STAGING_ORIGIN,
} from "../../scripts/preview-affiliate-session/functions/_shared/affiliate-proxy.mjs";

const sessionA = "a".repeat(43);
const sessionB = "b".repeat(43);
const functionsDir = fileURLToPath(new URL("../../scripts/preview-affiliate-session/functions/", import.meta.url));

function previewRequest(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const values = new Map(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  return {
    url: `https://${PREVIEW_HOST}${path}`,
    method: init.method ?? "GET",
    headers: { get: (name: string) => values.get(name.toLowerCase()) ?? null },
    text: async () => init.body ?? "",
  } as Request;
}

describe("preview affiliate session proxy", () => {
  it("keeps the functions out of production routing and the public build", async () => {
    const previewScript = readFileSync(new URL("../../scripts/deploy-preview-pages.mjs", import.meta.url), "utf8");
    const productionScript = readFileSync(new URL("../../scripts/deploy-production-release.mjs", import.meta.url), "utf8");
    expect(previewScript).toContain('join(here, "preview-affiliate-session")');
    expect(previewScript).toContain("cwd: PREVIEW_FUNCTIONS_DIR");
    expect(productionScript).toContain("cwd: repoRoot");
    expect(productionScript).not.toContain("preview-affiliate-session");
    expect(previewScript).toContain("/letter-vault/checkout-success.html /checkout-success.html 301");
    expect(previewScript).toContain("/letter-vault/checkout-cancelled.html /checkout-cancelled.html 301");
    expect(productionScript).not.toContain("checkout-success.html /checkout-success.html");
    expect(readFileSync(new URL("../../../scripts/pages-public-build.mjs", import.meta.url), "utf8")).not.toContain(
      "checkout-success.html /checkout-success.html",
    );
    expect(existsSync(fileURLToPath(new URL("../../../functions", import.meta.url)))).toBe(false);
    expect(shouldExcludePagesPath("letter-vault/scripts/preview-affiliate-session/functions/v1/affiliates/me.js")).toBe(true);
    expect(shouldExcludePagesPath("letter-vault/legal-drafts/affiliate-terms-2026-12-b.html")).toBe(true);
    expect(shouldExcludePagesPath("letter-vault/scripts/preview-affiliate-session/functions/_shared/affiliate-proxy.mjs")).toBe(true);

    const routes: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const abs = join(dir, name);
        if (statSync(abs).isDirectory()) {
          walk(abs);
          continue;
        }
        const source = readFileSync(abs, "utf8");
        if (!source.includes("export function onRequest")) continue;
        const route = `/${relative(functionsDir, abs).replaceAll("\\", "/").replace(/\.js$/, "")}`;
        routes.push(route);
      }
    };
    walk(functionsDir);
    expect(routes.sort()).toEqual([
      "/affiliate/terms-draft",
      "/v1/affiliates/login/consume",
      "/v1/affiliates/login/request",
      "/v1/affiliates/logout",
      "/v1/affiliates/me",
      "/v1/affiliates/terms",
    ]);
    const proxySource = readFileSync(new URL("../../scripts/preview-affiliate-session/functions/_shared/affiliate-proxy.mjs", import.meta.url), "utf8");
    await import("../../scripts/preview-affiliate-session/functions/v1/affiliates/login/request.js");
    await import("../../scripts/preview-affiliate-session/functions/v1/affiliates/login/consume.js");
    await import("../../scripts/preview-affiliate-session/functions/v1/affiliates/me.js");
    await import("../../scripts/preview-affiliate-session/functions/v1/affiliates/logout.js");
    await import("../../scripts/preview-affiliate-session/functions/v1/affiliates/terms.js");
    expect(proxySource).not.toContain("export function onRequest");
    expect(proxySource).not.toContain("console.");
  });

  it("opens the dashboard from the email link and keeps the same session across refresh", async () => {
    const calls: Array<{ url: string; authorization: string | null }> = [];
    const fetchImpl = async (input: string, init?: RequestInit) => {
      calls.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
      if (String(input).includes("/login/consume")) {
        return Response.json({ session_token: sessionA, ok: false });
      }
      return Response.json({ code: "test03", display_name: "Test 03", commissions: [] });
    };
    const opened = await handleAffiliateProxy(
      previewRequest("/v1/affiliates/login/consume?token=one-time-login"),
      fetchImpl,
    );
    expect(opened.status).toBe(200);
    expect(opened.headers.get("cache-control")).toContain("no-store");
    const setCookie = opened.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE}=${sessionA}`);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain(`Max-Age=${SESSION_MAX_AGE}`);
    expect(setCookie).not.toMatch(/Domain=/i);
    const openedBody = JSON.stringify(await opened.json());
    expect(openedBody).toBe('{"ok":true}');
    expect(openedBody).not.toContain(sessionA);

    const again = await handleAffiliateProxy(
      previewRequest("/v1/affiliates/me", { headers: { cookie: `${SESSION_COOKIE}=${sessionA}` } }),
      fetchImpl,
    );
    const reopened = await handleAffiliateProxy(
      previewRequest("/v1/affiliates/me", { headers: { cookie: `${SESSION_COOKIE}=${sessionA}` } }),
      fetchImpl,
    );
    expect(again.status).toBe(200);
    expect(reopened.status).toBe(200);
    expect(again.headers.get("set-cookie")).toBeNull();
    expect(reopened.headers.get("set-cookie")).toBeNull();
    expect(await again.json()).toEqual({ code: "test03", display_name: "Test 03", commissions: [] });
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
      "/v1/affiliates/login/consume",
      "/v1/affiliates/me",
      "/v1/affiliates/me",
    ]);
    expect(calls.every((call) => call.url.startsWith(STAGING_ORIGIN))).toBe(true);
    expect(calls[1].authorization).toBe(`Bearer ${sessionA}`);
    expect(calls[2].authorization).toBe(`Bearer ${sessionA}`);
  });

  it("returns an expired session to login and keeps partners isolated", async () => {
    const seen: string[] = [];
    const fetchImpl = async (_input: string, init?: RequestInit) => {
      const authorization = new Headers(init?.headers).get("authorization") ?? "";
      seen.push(authorization);
      if (authorization === `Bearer ${sessionA}`) return Response.json({ error: "affiliate_unauthorized" }, { status: 401 });
      return Response.json({ code: "test03", display_name: "Test 03", commissions: [] });
    };
    const expired = await handleAffiliateProxy(previewRequest("/v1/affiliates/me", { headers: { cookie: `${SESSION_COOKIE}=${sessionA}` } }), fetchImpl);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "affiliate_unauthorized" });
    expect(expired.headers.get("set-cookie")).toContain("Max-Age=0");
    const other = await handleAffiliateProxy(
      previewRequest("/v1/affiliates/me", {
        headers: { cookie: `${SESSION_COOKIE}=${sessionB}`, authorization: `Bearer ${sessionA}` },
      }),
      fetchImpl,
    );
    expect(other.status).toBe(200);
    expect(JSON.stringify(await other.json())).not.toContain(sessionA);
    expect(seen).toEqual([`Bearer ${sessionA}`, `Bearer ${sessionB}`]);
    const missing = await handleAffiliateProxy(previewRequest("/v1/affiliates/me"), fetchImpl);
    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "affiliate_login_required" });
    expect(seen).toHaveLength(2);
  });

  it("refuses every route outside the three affiliate calls and logout", async () => {
    const calls: string[] = [];
    const fetchImpl = async (input: string) => {
      calls.push(String(input));
      return Response.json({ ok: true });
    };
    for (const path of [
      "/v1/checkout/session",
      "/v1/admin/affiliates",
      "/v1/admin/affiliates/payouts",
      "/v1/webhooks/stripe",
      "/v1/affiliates/choice",
      "/v1/affiliates/logout",
      "/v1/affiliates/me/../checkout/session",
    ]) {
      const response = await handleAffiliateProxy(previewRequest(path, { method: "POST" }), fetchImpl);
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    const foreign = await handleAffiliateProxy(
      new Request("https://becoming366.com/v1/affiliates/me"),
      fetchImpl,
    );
    expect(foreign.status).toBe(404);
    const logout = await handleAffiliateLogout(previewRequest("/v1/affiliates/logout", { method: "POST" }));
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(calls).toEqual([]);
  });

  it("revokes the staging session before clearing the cookie", async () => {
    const calls: Array<{ url: string; authorization: string | null }> = [];
    const fetchImpl = async (input: string, init?: { headers?: Record<string, string> }) => {
      calls.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
      return Response.json({ ok: true, session_token: sessionA });
    };
    const response = await handleAffiliateLogout(
      previewRequest("/v1/affiliates/logout", {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=${sessionA}` },
      }),
      fetchImpl,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    expect(JSON.stringify(await response.json())).not.toContain(sessionA);
    expect(calls).toEqual([
      { url: `${STAGING_ORIGIN}/v1/affiliates/logout`, authorization: `Bearer ${sessionA}` },
    ]);
    calls.length = 0;
    const accepted = async () => Response.json({ ok: true });
    const cleared = await handleAffiliateLogout(
      previewRequest("/v1/affiliates/logout", {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=${sessionA}` },
      }),
      accepted,
    );
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ ok: true });
    expect(cleared.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("shows the full draft on the staging preview and hides it elsewhere", async () => {
    const legal = readFileSync(
      new URL("../../legal-drafts/affiliate-terms-2026-12-b.html", import.meta.url),
      "utf8",
    );
    expect(DRAFT_SOURCE).toBe(legal);
    const preview = await serveDraftTerms({
      request: new Request(`https://${PREVIEW_HOST}/affiliate/terms-draft?lang=hr`),
    });
    expect(preview.status).toBe(200);
    expect(preview.headers.get("x-robots-tag")).toContain("noindex");
    expect(preview.headers.get("cache-control")).toBe("no-store");
    const croatian = await preview.text();
    expect(croatian).toContain("STAGING TEST");
    expect(croatian).toContain("nije objavljeni ugovor");
    expect(croatian).toContain("affiliate-terms-2026-12-b");
    expect(croatian).toContain("1. Prijava i odobrenje");
    expect(croatian).not.toContain("<h2>1. Application and approval</h2>");
    const english = await serveDraftTerms({
      request: new Request(`https://${PREVIEW_HOST}/affiliate/terms-draft?lang=en`),
    });
    const englishText = await english.text();
    expect(englishText).toContain("not a published contract");
    expect(englishText).toContain("<h2>1. Application and approval</h2>");
    expect(englishText).not.toContain("<h2>1. Prijava i odobrenje</h2>");
    const production = await serveDraftTerms({
      request: new Request("https://becoming366.com/affiliate/terms-draft?lang=hr"),
    });
    expect(production.status).toBe(404);
    expect(await production.text()).not.toContain("affiliate-terms-2026-12-b");
  });

  it("keeps the production review and rollback out of the public site", () => {
    const review = readFileSync(new URL("../../legal-drafts/affiliate-terms-production-review.html", import.meta.url), "utf8");
    const preflight = readFileSync(new URL("../../migrations/preflight/production_affiliate_readonly.sql", import.meta.url), "utf8");
    const rollback = readFileSync(new URL("../../migrations/rollback/030_affiliate_terms_and_settlement_rollback.sql", import.meta.url), "utf8");
    const worker = readFileSync(new URL("../src/lib/affiliate-commission.ts", import.meta.url), "utf8");
    const page = readFileSync(new URL("../../affiliate/index.html", import.meta.url), "utf8");
    expect(shouldExcludePagesPath("letter-vault/legal-drafts/affiliate-terms-production-review.html")).toBe(true);
    expect(shouldExcludePagesPath("letter-vault/migrations/preflight/production_affiliate_readonly.sql")).toBe(true);
    expect(shouldExcludePagesPath("letter-vault/migrations/rollback/030_affiliate_terms_and_settlement_rollback.sql")).toBe(true);
    expect(review).toContain("ZA PREGLED VLASNICE");
    expect(review).toContain("FOR OWNER REVIEW");
    expect(review).toContain("affiliate-terms-2026-12-c");
    expect(review).toContain("NIJE VAŽEĆI UGOVOR");
    expect(review).toContain("NOT A CONTRACT IN FORCE");
    expect(review).toContain("elektroničko potpisivanje");
    expect(review).toContain("no electronic-signature step");
    expect(worker).toContain('AFFILIATE_TERMS_VERSION = "affiliate-terms-2026-12-b"');
    expect(page).not.toContain("affiliate-terms-2026-12-c");
    expect(preflight.toLowerCase()).not.toMatch(/\b(insert|update|delete|alter|drop)\b/);
    expect(rollback).toContain("rollback_blocked_acceptances_exist");
    expect(rollback).not.toContain("letter_vault_letters");
    expect(rollback).not.toContain("letter_vault_stripe_purchases");
    expect(rollback).not.toContain("letter_vault_entitlements");
    expect(rollback).not.toContain("letter_vault_delivery_attempts");
  });
});
