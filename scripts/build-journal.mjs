#!/usr/bin/env node
/**
 * Rebuild Journal listing, section pages, series page, homepage latest posts,
 * article series chrome, and sitemap journal URLs from each published article
 * in blog/.
 *
 * Add a new article by copying journal-unpublished/article-template.html into
 * blog/, then set:
 *   data-journal-section="Personal Essays" | "Practices & Techniques" | "Books Worth Reading" | "Guides"
 * Leave data-journal-section="" until the section is confirmed.
 * Optional series:
 *   data-journal-series="Becoming, in real time"
 *   data-journal-series-entry="1"
 *
 * Unpublished files live in journal-unpublished/ and are not read here.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..");
const BLOG_DIR = join(ROOT, "blog");

const SECTIONS = [
  {
    name: "Personal Essays",
    slug: "personal-essays",
    href: "journal/personal-essays.html",
  },
  {
    name: "Practices & Techniques",
    slug: "practices",
    href: "journal/practices.html",
  },
  {
    name: "Books Worth Reading",
    slug: "books",
    href: "journal/books.html",
  },
  {
    name: "Guides",
    slug: "guides",
    href: "journal/guides.html",
  },
];

const SECTION_ALIASES = new Map([
  ["personal essays", "Personal Essays"],
  ["personal-essays", "Personal Essays"],
  ["practices & techniques", "Practices & Techniques"],
  ["practices and techniques", "Practices & Techniques"],
  ["practices", "Practices & Techniques"],
  ["books worth reading", "Books Worth Reading"],
  ["books", "Books Worth Reading"],
  ["guides", "Guides"],
  ["guide", "Guides"],
]);

const SERIES = {
  name: "Becoming, in real time",
  slug: "becoming-in-real-time",
  href: "journal/series/becoming-in-real-time.html",
  intro: "A real-time diary of starting over. One honest entry at a time.",
};

const LIBRARY_INTRO = "Real life. Real growth. Written honestly.";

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
  if (!key) return "";
  return SECTION_ALIASES.get(key) || "";
}

function sectionByName(name) {
  return SECTIONS.find((section) => section.name === name) || null;
}

function readStoredTags(html) {
  const stored = firstMatch(html, /data-journal-tags="([^"]*)"/);
  if (stored) {
    return stored
      .split("|")
      .map((tag) => tag.trim())
      .filter(Boolean);
  }
  const tags = [...html.matchAll(/<span class="journal-tag[^"]*">([\s\S]*?)<\/span>/g)]
    .map((match) => decodeHtml(match[1].replace(/<[^>]+>/g, "").trim()))
    .filter(Boolean);
  if (tags.length) return tags;
  const fallback = firstMatch(html, /<(?:p|span) class="journal-editorial-cat">([\s\S]*?)<\/(?:p|span)>/);
  return fallback ? [fallback] : [];
}

function persistTagsAttribute(html, tags) {
  const value = escapeHtml(tags.join("|"));
  if (/data-journal-tags="[^"]*"/.test(html)) {
    return html.replace(/data-journal-tags="[^"]*"/, `data-journal-tags="${value}"`);
  }
  return html.replace(/<body\b([^>]*)>/, `<body$1 data-journal-tags="${value}">`);
}

function seriesLabel(article) {
  if (article.series !== SERIES.name || !article.seriesEntry) return "";
  return `BECOMING, IN REAL TIME · ENTRY ${article.seriesEntry}`;
}

function listingLabels(article) {
  const labels = [];
  const series = seriesLabel(article);
  if (series) labels.push(series);
  if (article.section) labels.push(article.section);
  for (const tag of article.tags) {
    if (tag && tag !== article.section && !labels.includes(tag)) labels.push(tag);
  }
  return labels;
}

function readArticles() {
  const files = readdirSync(BLOG_DIR).filter((name) => name.endsWith(".html"));
  const articles = [];

  for (const file of files) {
    const path = join(BLOG_DIR, file);
    let html = readFileSync(path, "utf8");
    const slug = file.replace(/\.html$/, "");
    const sectionRaw = firstMatch(html, /data-journal-section="([^"]*)"/);
    const section = normalizeSection(sectionRaw);
    if (sectionRaw && !section) {
      throw new Error(
        `blog/${file} has unknown data-journal-section="${sectionRaw}". Use Personal Essays, Practices & Techniques, Books Worth Reading, Guides, or leave it empty.`,
      );
    }

    const title = firstMatch(html, /<h1>([\s\S]*?)<\/h1>/);
    const date = firstMatch(html, /<p class="blog-date">([\s\S]*?)<\/p>/);
    const excerpt =
      firstMatch(html, /<meta name="journal-excerpt" content="([^"]*)"/) ||
      firstMatch(html, /<meta name="description" content="([^"]*)"/);
    const tags = readStoredTags(html);
    const series = firstMatch(html, /data-journal-series="([^"]*)"/);
    const seriesEntryRaw = firstMatch(html, /data-journal-series-entry="([^"]*)"/);
    const seriesEntry = seriesEntryRaw ? Number(seriesEntryRaw) : 0;

    if (!title || !date) {
      throw new Error(`blog/${file} is missing a title or date.`);
    }
    if (series && (!Number.isInteger(seriesEntry) || seriesEntry < 1)) {
      throw new Error(`blog/${file} has a series but no valid seriesEntry.`);
    }

    html = persistTagsAttribute(html, tags);
    writeFileSync(path, html);

    articles.push({
      slug,
      file,
      href: `blog/${file}`,
      title,
      date,
      dateValue: parseDate(date),
      excerpt,
      tags,
      section,
      series,
      seriesEntry: series ? seriesEntry : 0,
    });
  }

  articles.sort((a, b) => b.dateValue - a.dateValue || a.title.localeCompare(b.title));
  return articles;
}

function seriesArticles(articles) {
  return articles
    .filter((article) => article.series === SERIES.name && article.seriesEntry)
    .sort((a, b) => a.seriesEntry - b.seriesEntry || a.dateValue - b.dateValue);
}

function renderTags(labels) {
  if (!labels.length) return "";
  const items = labels
    .map(
      (tag) =>
        `<span class="journal-tag journal-editorial-cat">${escapeHtml(tag)}</span>`,
    )
    .join("");
  return `<p class="journal-tags">${items}</p>`;
}

function withPrefix(prefix, href) {
  if (!href) return href;
  if (href.startsWith("http") || href.startsWith("/")) return href;
  return `${prefix}${href}`;
}

function renderListItem(article, prefix) {
  const sectionAttr = article.section
    ? ` data-journal-section="${escapeHtml(article.section)}"`
    : "";
  return `        <article class="journal-list-item" data-journal-id="${escapeHtml(article.slug)}"${sectionAttr}>
          ${renderTags(listingLabels(article))}
          <h3 class="journal-editorial-title">
            <a href="${escapeHtml(withPrefix(prefix, article.href))}">${escapeHtml(article.title)}</a>
          </h3>
          <p class="blog-date">${escapeHtml(article.date)}</p>
          <p class="journal-editorial-excerpt">${escapeHtml(article.excerpt)}</p>
          <a href="${escapeHtml(withPrefix(prefix, article.href))}" class="journal-editorial-read">Read →</a>
        </article>`;
}

function renderHomeItem(article) {
  return `        <article class="journal-editorial-item" data-journal-id="${escapeHtml(article.slug)}">
          ${renderTags(listingLabels(article))}
          <h3 class="journal-editorial-title">
            <a href="${escapeHtml(article.href)}">${escapeHtml(article.title)}</a>
          </h3>
          <p class="blog-date">${escapeHtml(article.date)}</p>
          <p class="journal-editorial-excerpt">${escapeHtml(article.excerpt)}</p>
          <a href="${escapeHtml(article.href)}" class="journal-editorial-read">Read →</a>
        </article>`;
}

function renderTabs(active, prefix) {
  const items = [
    { name: "All", href: "blog.html", key: "all" },
    ...SECTIONS.map((section) => ({
      name: section.name,
      href: section.href,
      key: section.slug,
    })),
  ];
  const links = items
    .map((item) => {
      const isActive = item.key === active;
      return `        <a class="journal-category${isActive ? " is-active" : ""}" href="${escapeHtml(withPrefix(prefix, item.href))}"${isActive ? ' aria-current="page"' : ""}>${escapeHtml(item.name)}</a>`;
    })
    .join("\n");
  return `      <nav class="journal-categories" aria-label="Journal sections">
${links}
      </nav>`;
}

function renderSeriesCard(articles, prefix) {
  const entries = seriesArticles(articles);
  if (!entries.length) return "";
  const latest = entries[entries.length - 1];
  return `      <aside class="journal-series-card">
        <p class="journal-editorial-cat">Series</p>
        <h2 class="journal-editorial-title"><a href="${escapeHtml(withPrefix(prefix, SERIES.href))}">${escapeHtml(SERIES.name)}</a></h2>
        <p class="journal-editorial-excerpt">Latest: Entry ${latest.seriesEntry} — ${escapeHtml(latest.title)}</p>
        <a href="${escapeHtml(withPrefix(prefix, SERIES.href))}" class="journal-editorial-read">View series →</a>
      </aside>`;
}

function renderArticleGrid(articles, prefix, emptyMessage) {
  if (!articles.length) {
    return `      <p class="journal-empty">${escapeHtml(emptyMessage)}</p>`;
  }
  return `      <div class="journal-list">
${articles.map((article) => renderListItem(article, prefix)).join("\n\n")}
      </div>`;
}

function renderLibrary(articles, { active, prefix, sectionName, includeSeriesCard }) {
  const filtered = sectionName
    ? articles.filter((article) => article.section === sectionName)
    : articles;
  const emptyMessage = sectionName ? "Coming soon" : "No Journal articles yet.";
  const seriesCard =
    includeSeriesCard && (!sectionName || sectionName === "Personal Essays")
      ? renderSeriesCard(articles, prefix)
      : "";
  return [
    renderTabs(active, prefix),
    seriesCard,
    renderArticleGrid(filtered, prefix, emptyMessage),
  ]
    .filter(Boolean)
    .join("\n\n");
}

function pageShell({ title, description, canonical, prefix, heroTitle, heroIntro, main }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(canonical)}">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
  <link rel="icon" href="/favicon-16.png" type="image/png" sizes="16x16">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <meta name="theme-color" content="#faf7f2">
  <meta property="og:site_name" content="Becoming 366">
  <meta property="og:locale" content="en_US">
  <meta property="og:url" content="${escapeHtml(canonical)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="https://becoming366.com/images/og-default.png">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="https://becoming366.com/images/og-default.png">
  <link rel="stylesheet" href="${prefix}css/style.css">
</head>
<body>

<header class="site-header">
  <div class="container header-inner">
    <a href="${prefix}index.html" class="logo logo-image-link" aria-label="Becoming 366 home">
      <img src="${prefix}images/logo_becoming.png" alt="Becoming 366" class="logo-img" width="120" height="120">
    </a>
    <nav class="site-nav">
      <ul class="nav-desktop">
        <li><a href="${prefix}index.html">Home</a></li>
        <li><a href="${prefix}blog.html" class="active">Journal</a></li>
        <li><a href="/shop">SHOP</a></li>
        <li><a href="${prefix}about.html">About</a></li>
        <li><a href="${prefix}index.html#becoming-letter">Join the Letter</a></li>
        <li><a href="/letter-vault/">The Letter Vault</a></li>
      </ul>
      <button class="menu-toggle" aria-label="Open menu"><span></span><span></span><span></span></button>
      <ul class="nav-mobile">
        <li><a href="${prefix}index.html">Home</a></li>
        <li><a href="${prefix}blog.html">Journal</a></li>
        <li><a href="/shop">SHOP</a></li>
        <li><a href="${prefix}about.html">About</a></li>
        <li><a href="${prefix}index.html#becoming-letter">Join the Letter</a></li>
        <li><a href="/letter-vault/">The Letter Vault</a></li>
      </ul>
    </nav>
  </div>
</header>

<main>
  <section class="page-hero">
    <div class="container">
      <p class="section-tag">Journal</p>
      <h1>${escapeHtml(heroTitle)}</h1>
      <p>${escapeHtml(heroIntro)}</p>
    </div>
  </section>

  <section class="section" style="padding-top:0;">
    <div class="container">
${main}
    </div>
  </section>
</main>

<footer class="site-footer">
  <div class="container">
    <ul class="footer-nav">
      <li><a href="${prefix}index.html">Home</a></li>
      <li><a href="${prefix}blog.html">Journal</a></li>
      <li><a href="${prefix}about.html">About</a></li>
    </ul>
    <ul class="footer-legal">
      <li><a href="${prefix}privacy-policy.html">Privacy Policy</a></li>
      <li><a href="${prefix}terms.html">Terms &amp; Conditions</a></li>
      <li><a href="${prefix}cookie-policy.html">Cookie Policy</a></li>
      <li><a href="${prefix}refund-policy.html">Refund &amp; Digital Products Policy</a></li>
      <li><a href="${prefix}letter-vault/privacy-safety/">Letter Vault Privacy &amp; Safety</a></li>
    </ul>
    <p class="footer-copy">&copy; 2026 Becoming 366. All rights reserved.</p>
  </div>
</footer>

<script src="${prefix}js/main.js"></script>
</body>
</html>
`;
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
  let html = readFileSync(path, "utf8");
  if (!html.includes("<!-- JOURNAL_LIBRARY_START -->")) {
    html = html.replace("<!-- JOURNAL_SECTIONS_START -->", "<!-- JOURNAL_LIBRARY_START -->");
    html = html.replace("<!-- JOURNAL_SECTIONS_END -->", "<!-- JOURNAL_LIBRARY_END -->");
  }
  writeFileSync(
    path,
    replaceBlock(
      html,
      "<!-- JOURNAL_LIBRARY_START -->",
      "<!-- JOURNAL_LIBRARY_END -->",
      renderLibrary(articles, {
        active: "all",
        prefix: "",
        sectionName: "",
        includeSeriesCard: true,
      }),
    ),
  );
}

function writeJournalPages(articles) {
  mkdirSync(join(ROOT, "journal", "series"), { recursive: true });

  const libraryPage = (prefix, canonical) =>
    pageShell({
      title: "Journal — Becoming 366",
      description: "Honest writing on identity, mindset, habits, and becoming the woman you want to be.",
      canonical,
      prefix,
      heroTitle: "The Becoming Journal",
      heroIntro: LIBRARY_INTRO,
      main: renderLibrary(articles, {
        active: "all",
        prefix,
        sectionName: "",
        includeSeriesCard: true,
      }),
    });

  writeFileSync(
    join(ROOT, "journal.html"),
    libraryPage("", "https://becoming366.com/journal.html"),
  );
  writeFileSync(
    join(ROOT, "journal", "index.html"),
    libraryPage("../", "https://becoming366.com/journal.html"),
  );

  for (const section of SECTIONS) {
    writeFileSync(
      join(ROOT, "journal", `${section.slug}.html`),
      pageShell({
        title: `${section.name} — Becoming 366`,
        description: `${section.name} in The Becoming Journal.`,
        canonical: `https://becoming366.com/journal/${section.slug}.html`,
        prefix: "../",
        heroTitle: section.name,
        heroIntro: LIBRARY_INTRO,
        main: renderLibrary(articles, {
          active: section.slug,
          prefix: "../",
          sectionName: section.name,
          includeSeriesCard: section.name === "Personal Essays",
        }),
      }),
    );
  }

  const entries = seriesArticles(articles);
  const seriesItems = entries.length
    ? `      <div class="journal-list">
${entries
  .map(
    (article) => `        <article class="journal-list-item" data-journal-id="${escapeHtml(article.slug)}" data-journal-series-entry="${article.seriesEntry}">
          <p class="journal-tags"><span class="journal-tag journal-editorial-cat">ENTRY ${article.seriesEntry}</span></p>
          <h3 class="journal-editorial-title">
            <a href="${escapeHtml(withPrefix("../../", article.href))}">${escapeHtml(article.title)}</a>
          </h3>
          <p class="blog-date">${escapeHtml(article.date)}</p>
          <p class="journal-editorial-excerpt">${escapeHtml(article.excerpt)}</p>
          <a href="${escapeHtml(withPrefix("../../", article.href))}" class="journal-editorial-read">Read →</a>
        </article>`,
  )
  .join("\n\n")}
      </div>`
    : `      <p class="journal-empty">No series entries yet.</p>`;

  writeFileSync(
    join(ROOT, "journal", "series", `${SERIES.slug}.html`),
    pageShell({
      title: `${SERIES.name} — Becoming 366`,
      description: SERIES.intro,
      canonical: `https://becoming366.com/journal/series/${SERIES.slug}.html`,
      prefix: "../../",
      heroTitle: SERIES.name,
      heroIntro: SERIES.intro,
      main: `${renderTabs("", "../../")}\n\n${seriesItems}`,
    }),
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

function renderArticleLabels(article) {
  const parts = [];
  const series = seriesLabel(article);
  if (series) {
    parts.push(
      `      <p class="journal-tags"><span class="journal-tag journal-editorial-cat">${escapeHtml(series)}</span></p>`,
    );
  }
  if (article.section) {
    parts.push(
      `      <p class="journal-tags"><span class="journal-tag journal-editorial-cat">${escapeHtml(article.section)}</span></p>`,
    );
    const extraTags = article.tags.filter((tag) => tag !== article.section);
    if (extraTags.length) parts.push(`      ${renderTags(extraTags)}`);
  } else if (article.tags.length) {
    parts.push(`      ${renderTags(article.tags)}`);
  }
  return parts.join("\n");
}

function renderSeriesNav(article, entries) {
  if (article.series !== SERIES.name || !article.seriesEntry) return "";
  const index = entries.findIndex((entry) => entry.slug === article.slug);
  if (index === -1) return "";
  const prev = entries[index - 1];
  const next = entries[index + 1];
  if (!prev && !next) return "";
  const links = [];
  if (prev) {
    links.push(
      `      <a href="${escapeHtml(prev.file)}" class="text-link">← Previous entry</a>`,
    );
  }
  if (next) {
    links.push(
      `      <a href="${escapeHtml(next.file)}" class="text-link">Next entry →</a>`,
    );
  }
  return `    <nav class="journal-series-nav container" aria-label="Series entries">
${links.join("\n")}
    </nav>`;
}

function writeArticleChrome(articles) {
  const entries = seriesArticles(articles);
  for (const article of articles) {
    const path = join(BLOG_DIR, article.file);
    let html = readFileSync(path, "utf8");
    html = replaceBlock(
      html,
      "<!-- JOURNAL_ARTICLE_LABELS_START -->",
      "<!-- JOURNAL_ARTICLE_LABELS_END -->",
      renderArticleLabels(article),
    );
    html = replaceBlock(
      html,
      "<!-- JOURNAL_SERIES_NAV_START -->",
      "<!-- JOURNAL_SERIES_NAV_END -->",
      renderSeriesNav(article, entries),
    );
    writeFileSync(path, html);
  }
}

function sitemapUrl(loc, lastmod) {
  return `  <url>
    <loc>${loc}</loc>
    <lastmod>${lastmod}</lastmod>
  </url>`;
}

function writeSitemap(articles) {
  const path = join(ROOT, "sitemap.xml");
  const xml = readFileSync(path, "utf8");
  const kept = xml
    .replace(
      /\s*<url>\s*<loc>https:\/\/becoming366\.com\/blog\/[^<]+<\/loc>\s*<lastmod>[^<]*<\/lastmod>\s*<\/url>/g,
      "",
    )
    .replace(
      /\s*<url>\s*<loc>https:\/\/becoming366\.com\/journal(?:\.html|\/[^<]*)<\/loc>\s*<lastmod>[^<]*<\/lastmod>\s*<\/url>/g,
      "",
    );
  const today = "2027-01-02";
  const libraryEntries = [
    sitemapUrl("https://becoming366.com/journal.html", today),
    ...SECTIONS.map((section) =>
      sitemapUrl(`https://becoming366.com/journal/${section.slug}.html`, today),
    ),
    sitemapUrl(`https://becoming366.com/journal/series/${SERIES.slug}.html`, today),
  ];
  const articleEntries = articles.map((article) => {
    const lastmod = isoDate(article.date) || "2026-12-27";
    return sitemapUrl(`https://becoming366.com/blog/${article.slug}.html`, lastmod);
  });
  const entries = [...libraryEntries, ...articleEntries].join("\n");

  const marker = "  <url>\n    <loc>https://becoming366.com/privacy-policy.html</loc>";
  if (!kept.includes(marker)) {
    throw new Error("sitemap.xml is missing the privacy-policy marker used to insert journal URLs.");
  }
  writeFileSync(path, kept.replace(marker, `${entries}\n${marker}`));
}

const articles = readArticles();
writeArticleChrome(articles);
writeBlogPage(articles);
writeJournalPages(articles);
writeHomepage(articles);
writeSitemap(articles);

const counts = Object.fromEntries(
  SECTIONS.map((section) => [
    section.name,
    articles.filter((article) => article.section === section.name).length,
  ]),
);
counts.unassigned = articles.filter((article) => !article.section).length;
console.log(
  `Journal build OK: ${articles.length} published articles`,
  counts,
);
