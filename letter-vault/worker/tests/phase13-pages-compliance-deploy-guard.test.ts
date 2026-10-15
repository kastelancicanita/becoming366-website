import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertComplianceExcludedFromPagesDeploy } from "../../scripts/assert-compliance-pagesignore.mjs";
import {
  assertDistExcludesCompliance,
  buildPagesPublicOutput,
  DIST_DIR,
  REPO_ROOT,
  shouldExcludePagesPath,
} from "../../../scripts/pages-public-build.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const PAGESIGNORE_PATH = join(REPO_ROOT, ".pagesignore");
const DEPLOY_SCRIPT_PATH = join(
  REPO_ROOT,
  "letter-vault",
  "scripts",
  "deploy-production-release.mjs",
);
const PACKAGE_JSON_PATH = join(REPO_ROOT, "package.json");

describe("Pages production deploy — compliance exclusion guard", () => {
  it("repo-root .pagesignore exists and excludes compliance/", () => {
    expect(existsSync(PAGESIGNORE_PATH)).toBe(true);
    const content = readFileSync(PAGESIGNORE_PATH, "utf8");
    expect(content).toMatch(/^\s*compliance\/\s*$/m);
  });

  it("assertComplianceExcludedFromPagesDeploy passes for repo root", () => {
    expect(() => assertComplianceExcludedFromPagesDeploy(REPO_ROOT)).not.toThrow();
  });

  it("pages-public-build excludes compliance/ and keeps public site files", () => {
    buildPagesPublicOutput();
    assertDistExcludesCompliance(DIST_DIR);

    expect(existsSync(join(DIST_DIR, "index.html"))).toBe(true);
    expect(existsSync(join(DIST_DIR, "letter-vault", "index.html"))).toBe(true);
    expect(existsSync(join(DIST_DIR, "compliance"))).toBe(false);
    expect(existsSync(join(DIST_DIR, "letter-vault", "worker", "node_modules"))).toBe(
      false,
    );

    const redirects = readFileSync(join(DIST_DIR, "_redirects"), "utf8");
    expect(redirects).toContain("/compliance/* /404.html 404");
  });

  it("shouldExcludePagesPath blocks compliance paths", () => {
    expect(shouldExcludePagesPath("compliance")).toBe(true);
    expect(shouldExcludePagesPath("compliance/letter-vault/08-PROVIDER-REGISTER.md")).toBe(
      true,
    );
    expect(shouldExcludePagesPath("letter-vault/index.html")).toBe(false);
  });

  it("root package.json exposes pages:build", () => {
    const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(pkg.scripts?.["pages:build"]).toBe("node scripts/pages-public-build.mjs");
  });

  it("production deploy script builds dist/ and deploys dist (not repo root)", () => {
    const script = readFileSync(DEPLOY_SCRIPT_PATH, "utf8");
    expect(script).toContain("./assert-compliance-pagesignore.mjs");
    expect(script).toContain("pages-public-build.mjs");
    expect(script).toContain("npm run pages:build");
    expect(script).toContain("assertDistExcludesCompliance");
    expect(script).not.toMatch(/wrangler pages deploy "\."/);
    expect(script).toContain('wrangler pages deploy "${DIST_DIR}"');
  });

  it("preview Pages deploy uses sanitized dist/letter-vault only", () => {
    const script = readFileSync(
      join(REPO_ROOT, "letter-vault", "scripts", "deploy-preview-pages.mjs"),
      "utf8",
    );
    expect(script).toContain("npm run pages:build");
    expect(script).toContain("assertDistExcludesCompliance");
    expect(script).toContain("PREVIEW_DEPLOY_DIR");
    expect(script).toContain('wrangler pages deploy "${PREVIEW_DEPLOY_DIR}"');
    expect(script).not.toMatch(/wrangler pages deploy "\.\."/);
    expect(script).toContain("/compliance/* /404.html 404");
  });
});
