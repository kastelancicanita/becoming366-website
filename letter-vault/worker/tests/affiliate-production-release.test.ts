import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { shouldExcludePagesPath } from "../../../scripts/pages-public-build.mjs";
import {
  handleAffiliateLogout,
  handleAffiliateProxy,
  PRODUCTION_ORIGIN,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
} from "../../scripts/production-affiliate-session/functions/_shared/affiliate-proxy.mjs";

const sessionA = "a".repeat(43);
const functionsDir = fileURLToPath(
  new URL("../../scripts/production-affiliate-session/functions/", import.meta.url),
);

function productionRequest(
  host: string,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
) {
  const values = new Map(Object.entries(init.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  return {
    url: `https://${host}${path}`,
    method: init.method ?? "GET",
    headers: { get: (name: string) => values.get(name.toLowerCase()) ?? null },
    text: async () => init.body ?? "",
  } as Request;
}

describe("production affiliate release package", () => {
  it("stays out of the public build and has no draft route", () => {
    const productionScript = readFileSync(new URL("../../scripts/deploy-production-release.mjs", import.meta.url), "utf8");
    expect(productionScript).not.toContain("production-affiliate-session");
    expect(shouldExcludePagesPath("letter-vault/scripts/production-affiliate-session/board/index.html")).toBe(true);
    expect(shouldExcludePagesPath("letter-vault/scripts/production-affiliate-session/board/terms.html")).toBe(true);
    expect(shouldExcludePagesPath("letter-vault/scripts/production-affiliate-session/functions/v1/affiliates/me.js")).toBe(true);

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
        routes.push(`/${relative(functionsDir, abs).replaceAll("\\", "/").replace(/\.js$/, "")}`);
      }
    };
    walk(functionsDir);
    expect(routes.sort()).toEqual([
      "/v1/affiliates/login/consume",
      "/v1/affiliates/login/request",
      "/v1/affiliates/logout",
      "/v1/affiliates/me",
      "/v1/affiliates/terms",
    ]);
  });

  it("serves the partner board only as a prepared production page", () => {
    const page = readFileSync(new URL("../../scripts/production-affiliate-session/board/index.html", import.meta.url), "utf8");
    const staging = readFileSync(new URL("../../affiliate/index.html", import.meta.url), "utf8");
    expect(page).toContain("affiliate-terms-2026-12-e");
    expect(page).not.toContain("affiliate-terms-2026-12-c");
    expect(page).toContain("https://becoming366.com/letter-vault/?ref=");
    expect(page).toContain("/letter-vault/affiliate/terms.html?lang=");
    expect(page).toContain("Pročitao/la sam i prihvaćam Uvjete partnerskog programa.");
    expect(page).toContain("Aktiviraj partnersku poveznicu");
    expect(page).toContain("I have read and accept the Affiliate Programme Terms.");
    expect(page).toContain("Activate referral link");
    expect(page).not.toContain("STAGING");
    expect(page).not.toContain("Stripe Sandbox");
    expect(page).not.toContain("nacrt");
    expect(page).not.toContain("terms-draft");
    expect(page).not.toContain("letter-vault-phase7-preview");
    expect(page).not.toContain("workers.dev");
    expect(staging).toContain("affiliate-terms-2026-12-b");
    expect(staging).not.toContain("affiliate-terms-2026-12-c");
    expect(staging).not.toContain("affiliate-terms-2026-12-e");
  });

  it("publishes terms version e", () => {
    const terms = readFileSync(new URL("../../scripts/production-affiliate-session/board/terms.html", import.meta.url), "utf8");
    const admin = readFileSync(new URL("../../scripts/production-affiliate-session/board/admin.html", import.meta.url), "utf8");
    expect(terms).toContain("affiliate-terms-2026-12-e");
    expect(terms).not.toContain("affiliate-terms-2026-12-c");
    expect(terms).not.toContain("NIJE OBJAVLJENO");
    expect(terms).not.toContain("NOT A CONTRACT IN FORCE");
    expect(terms).toContain("noindex");
    expect(terms).toContain("20 %");
    expect(admin).toContain("https://letter-vault-api-production.kastelancic-anita.workers.dev");
    expect(admin).toContain("https://becoming366.com/letter-vault/?ref=");
    expect(admin).not.toContain("letter-vault-api-staging");
    expect(admin).not.toContain("letter-vault-phase7-preview");
    expect(admin).not.toContain("STAGING");
    expect(admin).not.toContain("Stripe Sandbox");
    expect(admin).not.toContain("localStorage");
    expect(admin).not.toContain("sessionStorage");
    expect(admin).not.toContain("document.cookie");
  });

  it("answers only on the production hosts and never returns the session token", async () => {
    const fetchImpl = async (input: string) => {
      expect(String(input).startsWith(PRODUCTION_ORIGIN)).toBe(true);
      if (String(input).includes("/login/consume")) return Response.json({ session_token: sessionA });
      return Response.json({ code: "prodana1", commissions: [] });
    };
    const wrongHost = await handleAffiliateProxy(
      productionRequest("letter-vault-phase7-preview.becoming366-website.pages.dev", "/v1/affiliates/me"),
      fetchImpl,
    );
    expect(wrongHost.status).toBe(404);

    const opened = await handleAffiliateProxy(
      productionRequest("www.becoming366.com", "/v1/affiliates/login/consume?token=one-time-login"),
      fetchImpl,
    );
    expect(opened.status).toBe(200);
    const setCookie = opened.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain(`${SESSION_COOKIE}=${sessionA}`);
    expect(setCookie).toContain(`Max-Age=${SESSION_MAX_AGE}`);
    expect(setCookie).not.toMatch(/Domain=/i);
    expect(JSON.stringify(await opened.json())).toBe('{"ok":true}');

    const me = await handleAffiliateProxy(
      productionRequest("becoming366.com", "/v1/affiliates/me", {
        headers: { cookie: `${SESSION_COOKIE}=${sessionA}` },
      }),
      fetchImpl,
    );
    expect(me.status).toBe(200);
    expect(JSON.stringify(await me.json())).not.toContain(sessionA);

    const loggedOut = await handleAffiliateLogout(
      productionRequest("becoming366.com", "/v1/affiliates/logout", {
        method: "POST",
        headers: { cookie: `${SESSION_COOKIE}=${sessionA}` },
      }),
      async () => Response.json({ ok: true }),
    );
    expect(loggedOut.status).toBe(200);
    expect(loggedOut.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
