#!/usr/bin/env node
/**
 * Staging/preview Pages only — Letter Vault at site root + site assets for CSS/legal.
 * Does NOT deploy Worker or production (main branch).
 */
import { execSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertDistExcludesCompliance,
  assertDistExcludesSensitive,
  DIST_DIR,
} from "../../scripts/pages-public-build.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const PREVIEW_DEPLOY_DIR = join(DIST_DIR, "letter-vault");
/**
 * Wrangler binds Pages Functions to <cwd>/functions.
 * This directory is preview-only. Production deploy stays at the repo root,
 * which has no functions directory, so these routes are not part of production.
 */
const PREVIEW_FUNCTIONS_DIR = join(here, "preview-affiliate-session");

function rewritePreviewHtml(filePath) {
  let html = readFileSync(filePath, "utf8");
  html = html
    .replaceAll('href="../css/style.css"', 'href="css/style.css"')
    .replaceAll('href="../css/vault-sales.css"', 'href="css/vault-sales.css"')
    .replaceAll('href="../../terms.html"', 'href="terms.html"')
    .replaceAll('href="../../refund-policy.html"', 'href="refund-policy.html"')
    .replaceAll('href="../terms.html"', 'href="terms.html"')
    .replaceAll('href="../refund-policy.html"', 'href="refund-policy.html"')
    .replaceAll('href="../privacy-policy.html"', 'href="privacy-policy.html"')
    .replaceAll('href="../cookie-policy.html"', 'href="cookie-policy.html"')
    .replaceAll('href="../index.html"', 'href="https://becoming366.com/"')
    .replaceAll('href="../blog.html"', 'href="https://becoming366.com/blog.html"')
    .replaceAll('href="../about.html"', 'href="https://becoming366.com/about.html"')
    .replaceAll('href="../index.html#becoming-letter"', 'href="https://becoming366.com/#becoming-letter"')
    .replaceAll('src="../images/', 'src="images/')
    .replaceAll('srcset="../images/', 'srcset="images/')
    .replaceAll('href="/letter-vault/"', 'href="/"')
    .replaceAll('href="/letter-vault/app/', 'href="/app/')
    .replaceAll('"/letter-vault/app/"', '"/app/"');
  // Legal note links inside i18n dictionaries use ../ — also fix inline HTML notes
  writeFileSync(filePath, html);
}

function rewriteAppHtml(filePath) {
  let html = readFileSync(filePath, "utf8");
  html = html
    .replaceAll('href="../../terms.html"', 'href="/terms.html"')
    .replaceAll('href="../../refund-policy.html"', 'href="/refund-policy.html"')
    .replaceAll('href="../privacy-safety/', 'href="/privacy-safety/')
    .replaceAll('href="../contract-withdrawal.html"', 'href="/contract-withdrawal.html"');
  writeFileSync(filePath, html);
}

function rewriteI18nLegalHrefs(filePath) {
  if (!existsSync(filePath)) return;
  let js = readFileSync(filePath, "utf8");
  js = js
    .replaceAll('href="../terms.html"', 'href="terms.html"')
    .replaceAll('href="../refund-policy.html"', 'href="refund-policy.html"');
  writeFileSync(filePath, js);
}

console.log("Building public Pages output (private paths excluded)...");
execSync("npm run pages:build", { stdio: "inherit", cwd: repoRoot });
assertDistExcludesCompliance(DIST_DIR);
assertDistExcludesSensitive(DIST_DIR);

if (!existsSync(join(PREVIEW_DEPLOY_DIR, "index.html"))) {
  throw new Error("dist/letter-vault/index.html missing after pages:build.");
}
if (!existsSync(join(PREVIEW_DEPLOY_DIR, "app", "index.html"))) {
  throw new Error("dist/letter-vault/app/index.html missing after pages:build.");
}

// Site CSS + fonts (Croatian latin-ext Cormorant lives here)
const previewCss = join(PREVIEW_DEPLOY_DIR, "css");
mkdirSync(previewCss, { recursive: true });
for (const name of ["style.css", "vault-sales.css", "fonts.css"]) {
  const src = join(DIST_DIR, "css", name);
  if (existsSync(src)) cpSync(src, join(previewCss, name));
}
const fontsSrc = join(DIST_DIR, "fonts");
const fontsDst = join(PREVIEW_DEPLOY_DIR, "fonts");
if (existsSync(fontsSrc)) {
  mkdirSync(fontsDst, { recursive: true });
  for (const name of readdirSync(fontsSrc)) {
    cpSync(join(fontsSrc, name), join(fontsDst, name));
  }
}

// Home / logo images referenced as ../images on sales
const imagesHomeSrc = join(DIST_DIR, "images", "home");
const imagesHomeDst = join(PREVIEW_DEPLOY_DIR, "images", "home");
if (existsSync(imagesHomeSrc)) {
  mkdirSync(imagesHomeDst, { recursive: true });
  for (const name of readdirSync(imagesHomeSrc)) {
    cpSync(join(imagesHomeSrc, name), join(imagesHomeDst, name));
  }
}
const logoSrc = join(DIST_DIR, "images", "logo_becoming.png");
if (existsSync(logoSrc)) {
  mkdirSync(join(PREVIEW_DEPLOY_DIR, "images"), { recursive: true });
  cpSync(logoSrc, join(PREVIEW_DEPLOY_DIR, "images", "logo_becoming.png"));
}

// Legal pages for working footer / purchase links in isolated preview
for (const name of [
  "terms.html",
  "refund-policy.html",
  "privacy-policy.html",
  "cookie-policy.html",
  "404.html",
]) {
  const src = join(DIST_DIR, name);
  if (existsSync(src)) cpSync(src, join(PREVIEW_DEPLOY_DIR, name));
}

// Preview hosts Letter Vault at site root — rewrite site-legal links that assume /letter-vault/.
for (const name of ["refund-policy.html", "cookie-policy.html", "terms.html", "privacy-policy.html"]) {
  const legalPath = join(PREVIEW_DEPLOY_DIR, name);
  if (!existsSync(legalPath)) continue;
  let html = readFileSync(legalPath, "utf8");
  html = html
    .replaceAll('href="letter-vault/contract-withdrawal.html"', 'href="contract-withdrawal.html"')
    .replaceAll('href="letter-vault/privacy-safety/"', 'href="privacy-safety/"')
    .replaceAll('href="/letter-vault/contract-withdrawal.html"', 'href="/contract-withdrawal.html"')
    .replaceAll('href="/letter-vault/privacy-safety/"', 'href="/privacy-safety/"')
    .replaceAll('href="/letter-vault/"', 'href="/"')
    .replaceAll('src="letter-vault/js/', 'src="js/');
  writeFileSync(legalPath, html);
}

rewritePreviewHtml(join(PREVIEW_DEPLOY_DIR, "index.html"));
if (existsSync(join(PREVIEW_DEPLOY_DIR, "sales.html"))) {
  rewritePreviewHtml(join(PREVIEW_DEPLOY_DIR, "sales.html"));
}
if (existsSync(join(PREVIEW_DEPLOY_DIR, "contract-withdrawal.html"))) {
  rewritePreviewHtml(join(PREVIEW_DEPLOY_DIR, "contract-withdrawal.html"));
}
rewriteAppHtml(join(PREVIEW_DEPLOY_DIR, "app", "index.html"));
rewriteI18nLegalHrefs(join(PREVIEW_DEPLOY_DIR, "js", "i18n", "hr.js"));
// HR refund body is injected at runtime — rewrite LV paths for preview root mount.
{
  const refundHr = join(PREVIEW_DEPLOY_DIR, "js", "i18n", "hr-refund-body.js");
  if (existsSync(refundHr)) {
    let js = readFileSync(refundHr, "utf8");
    js = js
      .replaceAll('href="letter-vault/contract-withdrawal.html"', 'href="contract-withdrawal.html"')
      .replaceAll('href="letter-vault/privacy-safety/"', 'href="privacy-safety/"');
    writeFileSync(refundHr, js);
  }
}

// DEMO / REVIEW: inject ONLY into this isolated preview deploy (not production HTML).
const demoSrc = join(here, "preview-demo", "demo-review.js");
const demoDst = join(PREVIEW_DEPLOY_DIR, "js", "demo-review.js");
const appHtmlPath = join(PREVIEW_DEPLOY_DIR, "app", "index.html");
const sourceAppHtml = join(repoRoot, "letter-vault", "app", "index.html");
if (!existsSync(demoSrc)) {
  throw new Error("preview-demo/demo-review.js missing — cannot build demo preview.");
}
if (existsSync(demoDst)) {
  throw new Error(
    "demo-review.js was already in public Pages output — it must live only under scripts/preview-demo/.",
  );
}
if (
  existsSync(sourceAppHtml) &&
  readFileSync(sourceAppHtml, "utf8").includes("demo-review.js")
) {
  throw new Error(
    "letter-vault/app/index.html must not reference demo-review.js (preview inject only).",
  );
}
cpSync(demoSrc, demoDst);
let appHtml = readFileSync(appHtmlPath, "utf8");
if (appHtml.includes("demo-review.js")) {
  throw new Error("app/index.html already references demo-review.js before preview inject.");
}
const demoTag = '  <script src="../js/demo-review.js"></script>\n';
const configTag = '<script src="../js/config.js"></script>';
if (!appHtml.includes(configTag)) {
  throw new Error("Could not find config.js script tag to inject demo-review.js after.");
}
appHtml = appHtml.replace(configTag, configTag + "\n" + demoTag);
writeFileSync(appHtmlPath, appHtml);
if (!readFileSync(appHtmlPath, "utf8").includes('src="../js/demo-review.js"')) {
  throw new Error("Failed to inject demo-review.js into preview app HTML.");
}
console.log("Preview-only DEMO review script injected into /app/ (?demo=1).");

// Demo email template previews (static; no send)
const emailPreviewSrc = join(here, "preview-demo", "email-previews.html");
const emailPreviewDst = join(PREVIEW_DEPLOY_DIR, "demo-email-previews.html");
if (existsSync(emailPreviewSrc)) {
  cpSync(emailPreviewSrc, emailPreviewDst);
  console.log("Preview-only email template previews copied.");
}

const previewRedirectsPath = join(PREVIEW_DEPLOY_DIR, "_redirects");
const complianceBlockRule = "/compliance/* /404.html 404";
const redirectsText = existsSync(previewRedirectsPath)
  ? readFileSync(previewRedirectsPath, "utf8")
  : "";
if (!redirectsText.includes("/compliance/*")) {
  appendFileSync(previewRedirectsPath, `\n${complianceBlockRule}\n`);
}

// Preview serves Letter Vault at the site root. Stripe still returns to the
// production-shaped /letter-vault/ paths, so only this preview aliases them.
const previewCheckoutReturns = [
  "/letter-vault/checkout-success.html /checkout-success.html 301",
  "/letter-vault/checkout-cancelled.html /checkout-cancelled.html 301",
];
let previewRedirects = readFileSync(previewRedirectsPath, "utf8");
for (const rule of previewCheckoutReturns) {
  if (!previewRedirects.includes(rule)) {
    appendFileSync(previewRedirectsPath, `${rule}\n`);
    previewRedirects += `${rule}\n`;
  }
}

console.log("Deploying letter-vault preview branch (Pages only)...");
execSync(
  `npx wrangler pages deploy "${PREVIEW_DEPLOY_DIR}" --project-name=becoming366-website --branch=letter-vault-phase7-preview --commit-dirty=true`,
  { stdio: "inherit", cwd: PREVIEW_FUNCTIONS_DIR },
);

console.log("Preview URL: https://letter-vault-phase7-preview.becoming366-website.pages.dev/?lang=hr");
