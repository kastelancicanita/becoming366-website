#!/usr/bin/env node
/**
 * Rebuild Journal listing, homepage latest posts, and sitemap journal URLs
 * from each published article in blog/.
 *
 * Add a new article by copying journal-unpublished/article-template.html into
 * blog/, then set one field on that file:
 *   data-journal-section="The Journal" | "Practices" | "Books Worth Reading" | "Guides"
 *
 * Empty sections are omitted. Unpublished files live in journal-unpublished/
 * and are not read here.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const BLOG_DIR = join(ROOT, "blog");

const SECTIONS = [
  "The Journal",
  "Practices",
  "Books Worth Reading",
  "Guides",
];

const SECTION_ALIASES = new Map([
  ["the journal", "The Journal"],
  ["journal", "The Journal"],
  ["practices", "Practices"],
  ["practice", "Practices"],
  ["books worth reading", "Books Worth Reading"],
  ["books", "Books Worth Reading"],
  ["guides", "Guides"],
  ["guide", "Guides"],
]);

function decodeHtml(value) {
  return String(value)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function firstMatch(html, pattern) {
  const match = html.match(pattern);
  return match ? decodeHtml(match[1].trim()) : "";
}

function parseDate(label) {
  const time = Date.parse(label);
  return Number.isNaN(time) ? 0 : time;
}

function isoDate(label) {
  const time = parseDate(label);
  if (!time) return "";
  return new Date(time).toISOString().slice(0, 10);
}

function normalizeSection(raw) {
  const key = String(raw || "").trim().toLowerCase();
  return SECTION_ALIASES.get(key) || "";
}

function readTags(html) {
  const tags = [...html.matchAll(/<span class="journal-tag[^"]*">([\s\S]*?)<\/span>/g)]
    .map((match) => decodeHtml(match[1].replace(/<[^>]+>/g, "").trim()))
    .filter(Boolean);
  if (tags.length) return tags;
  const fallback = firstMatch(html, /<(?:p|span) class="journal-editorial-cat">([\s\S]*?)<\/(?:p|span)>/);
  return fallback ? [fallback] : [];
}

function readArticles() {
  const files = readdirSync(BLOG_DIR).filter((name) => name.endsWith(".html"));
  const articles = [];

  for (const file of files) {
    const html = readFileSync(join(BLOG_DIR, file), "utf8");
    const slug = file.replace(/\.html$/, "");
    const sectionRaw = firstMatch(html, /data-journal-section="([^"]+)"/);
    const section = normalizeSection(sectionRaw);
    if (!section) {
      throw new Error(
        `blog/${file} is missing data-journal-section. Use The Journal, Practices, Books Worth Reading, or Guides.`,
      );
    }

    const title = firstMatch(html, /<h1>([\s\S]*?)<\/h1>/);
    const date = firstMatch(html, /<p class="blog-date">([\s\S]*?)<\/p>/);
    const excerpt =
      firstMatch(html, /<meta name="journal-excerpt" content="([^"]*)"/) ||
      firstMatch(html, /<meta name="description" content="([^"]*)"/);
    const tags = readTags(html);

    if (!title || !date) {
      throw new Error(`blog/${file} is missing a title or date.`);
    }

    articles.push({
      slug,
      href: `blog/${file}`,
      title,
      date,
      dateValue: parseDate(date),
      excerpt,
      tags,
      section,
    });
  }

  articles.sort((a, b) => b.dateValue - a.dateValue || a.title.localeCompare(b.title));
  return articles;
}

function renderTags(tags) {
  if (!tags.length) return "";
  const items = tags
    .map(
      (tag) =>
        `<span class="journal-tag journal-editorial-cat">${escapeHtml(tag)}</span>`,
    )
    .join("");
  return `<p class="journal-tags">${items}</p>`;
}

function renderListItem(article) {
  return `        <article class="journal-list-item" data-journal-id="${escapeHtml(article.slug)}" data-journal-section="${escapeHtml(article.section)}">
          ${renderTags(article.tags)}
          <h3 class="journal-editorial-title">
            <a href="${escapeHtml(article.href)}">${escapeHtml(article.title)}</a>
          </h3>
          <p class="blog-date">${escapeHtml(article.date)}</p>
          <p class="journal-editorial-excerpt">${escapeHtml(article.excerpt)}</p>
          <a href="${escapeHtml(article.href)}" class="journal-editorial-read">Read →</a>
        </article>`;
}

function renderHomeItem(article) {
  return `        <article class="journal-editorial-item" data-journal-id="${escapeHtml(article.slug)}">
          ${renderTags(article.tags)}
          <h3 class="journal-editorial-title">
            <a href="${escapeHtml(article.href)}">${escapeHtml(article.title)}</a>
          </h3>
          <p class="blog-date">${escapeHtml(article.date)}</p>
          <p class="journal-editorial-excerpt">${escapeHtml(article.excerpt)}</p>
          <a href="${escapeHtml(article.href)}" class="journal-editorial-read">Read →</a>
        </article>`;
}

function renderSections(articles) {
  return SECTIONS.map((section) => {
    const items = articles.filter((article) => article.section === section);
    if (items.length === 0) return "";
    const headingId = `journal-section-${section.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    return `      <section class="journal-section" aria-labelledby="${headingId}">
        <h2 class="journal-section-title" id="${headingId}">${escapeHtml(section)}</h2>
        <div class="journal-list">
${items.map(renderListItem).join("\n\n")}
        </div>
      </section>`;
  })
    .filter(Boolean)
    .join("\n\n");
}

function replaceBlock(source, start, end, inner) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end);
  if (startAt === -1 || endAt === -1 || endAt < startAt) {
    throw new Error(`Missing journal markers ${start} / ${end}`);
  }
  return `${source.slice(0, startAt + start.length)}\n${inner}\n${source.slice(endAt)}`;
}

function writeBlogPage(articles) {
  const path = join(ROOT, "blog.html");
  const html = readFileSync(path, "utf8");
  writeFileSync(
    path,
    replaceBlock(
      html,
      "<!-- JOURNAL_SECTIONS_START -->",
      "<!-- JOURNAL_SECTIONS_END -->",
      renderSections(articles),
    ),
  );
}

function writeHomepage(articles) {
  const path = join(ROOT, "index.html");
  const html = readFileSync(path, "utf8");
  const latest = articles.slice(0, 3).map(renderHomeItem).join("\n\n");
  writeFileSync(
    path,
    replaceBlock(
      html,
      "<!-- JOURNAL_HOME_START -->",
      "<!-- JOURNAL_HOME_END -->",
      latest,
    ),
  );
}

function writeSitemap(articles) {
  const path = join(ROOT, "sitemap.xml");
  const xml = readFileSync(path, "utf8");
  const kept = xml.replace(
    /\s*<url>\s*<loc>https:\/\/becoming366\.com\/blog\/[^<]+<\/loc>\s*<lastmod>[^<]*<\/lastmod>\s*<\/url>/g,
    "",
  );
  const entries = articles
    .map((article) => {
      const lastmod = isoDate(article.date) || "2026-12-27";
      return `  <url>
    <loc>https://becoming366.com/blog/${article.slug}.html</loc>
    <lastmod>${lastmod}</lastmod>
  </url>`;
    })
    .join("\n");

  const marker = "  <url>\n    <loc>https://becoming366.com/privacy-policy.html</loc>";
  if (!kept.includes(marker)) {
    throw new Error("sitemap.xml is missing the privacy-policy marker used to insert journal URLs.");
  }
  writeFileSync(path, kept.replace(marker, `${entries}\n${marker}`));
}

const articles = readArticles();
writeBlogPage(articles);
writeHomepage(articles);
writeSitemap(articles);

const counts = Object.fromEntries(
  SECTIONS.map((section) => [
    section,
    articles.filter((article) => article.section === section).length,
  ]),
);
console.log(
  `Journal build OK: ${articles.length} published articles`,
  counts,
);
