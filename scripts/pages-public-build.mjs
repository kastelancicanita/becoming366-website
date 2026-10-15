import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(here, "..");
export const DIST_DIR = join(REPO_ROOT, "dist");

function toPosix(path) {
  return path.split("\\").join("/");
}

export function shouldExcludePagesPath(relPath) {
  const rel = toPosix(relPath);
  if (!rel || rel === ".") return false;

  if (rel === "compliance" || rel.startsWith("compliance/")) return true;
  if (rel === "dist" || rel.startsWith("dist/")) return true;
  if (rel === ".git" || rel.startsWith(".git/")) return true;
  if (rel === ".wrangler" || rel.startsWith(".wrangler/") || rel.includes("/.wrangler/")) {
    return true;
  }
  if (
    rel === "node_modules" ||
    rel.startsWith("node_modules/") ||
    /(^|\/)node_modules(\/|$)/.test(rel)
  ) {
    return true;
  }

  return false;
}

function listFilesRecursive(dir, baseDir = dir, files = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const rel = toPosix(relative(baseDir, abs));
    if (shouldExcludePagesPath(rel)) continue;

    const entry = statSync(abs);
    if (entry.isDirectory()) {
      listFilesRecursive(abs, baseDir, files);
      continue;
    }
    files.push(rel);
  }
  return files;
}

function copyPublicTree(sourceRoot, targetRoot, relativeDir = "") {
  const currentSource = relativeDir ? join(sourceRoot, relativeDir) : sourceRoot;

  for (const name of readdirSync(currentSource)) {
    const rel = relativeDir ? `${toPosix(relativeDir)}/${name}` : name;
    if (shouldExcludePagesPath(rel)) continue;

    const sourcePath = join(sourceRoot, rel);
    const targetPath = join(targetRoot, rel);
    const entry = statSync(sourcePath);

    if (entry.isDirectory()) {
      mkdirSync(targetPath, { recursive: true });
      copyPublicTree(sourceRoot, targetRoot, rel);
      continue;
    }

    mkdirSync(dirname(targetPath), { recursive: true });
    cpSync(sourcePath, targetPath);
  }
}

function ensureComplianceRedirectBlocked(outDir) {
  const blockRule = "/compliance/* /404.html 404";
  const redirectsPath = join(outDir, "_redirects");

  if (existsSync(redirectsPath)) {
    const existing = readFileSync(redirectsPath, "utf8");
    if (!existing.includes("/compliance/*")) {
      appendFileSync(redirectsPath, `\n${blockRule}\n`);
    }
    return;
  }

  writeFileSync(redirectsPath, `${blockRule}\n`);
}

/** Build Cloudflare Pages public output without internal compliance documents. */
export function buildPagesPublicOutput(root = REPO_ROOT, outDir = DIST_DIR) {
  if (existsSync(outDir)) {
    rmSync(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  mkdirSync(outDir, { recursive: true });
  copyPublicTree(root, outDir);
  ensureComplianceRedirectBlocked(outDir);
  return outDir;
}

export function assertDistExcludesCompliance(outDir = DIST_DIR) {
  if (!existsSync(outDir)) {
    throw new Error("Pages build output dist/ is missing — run pages:build first.");
  }

  const leaked = listFilesRecursive(outDir).filter(
    (rel) => rel === "compliance" || rel.startsWith("compliance/"),
  );
  if (leaked.length > 0) {
    throw new Error(
      `compliance files present in Pages output: ${leaked.slice(0, 5).join(", ")}`,
    );
  }
}

const isMain =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isMain) {
  buildPagesPublicOutput();
  assertDistExcludesCompliance();
  console.log(`Pages public build OK: ${DIST_DIR} (compliance/ excluded)`);
}
