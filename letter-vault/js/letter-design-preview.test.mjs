import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const design = require("./letter-design-preview.js");
const appJs = readFileSync(join(here, "app.js"), "utf8");

const sample = {
  dear: "Dear Nora,",
  body: "I am writing this on a quiet Sunday.\n\nWith care,\nElena",
  deliveryAt: "2032-10-17T12:00:00.000Z",
  myself: false,
  senderName: "Elena Marlow",
};

test("timeless is the default design", () => {
  assert.equal(design.DEFAULT_DESIGN, "timeless");
  assert.equal(design.normalizeDesign(""), "timeless");
  assert.equal(design.normalizeDesign("unknown"), "timeless");
});

test("all four designs render the same letter before the privacy notice", () => {
  for (const item of design.DESIGNS) {
    const html = design.renderPreview({ ...sample, design: item.key });
    const letterAt = html.indexOf("Dear Nora,");
    const noticeAt = html.indexOf("WHY ARE YOU RECEIVING THIS?");
    assert.ok(letterAt > 0, item.key);
    assert.ok(noticeAt > letterAt, item.key);
    assert.match(html, /I am writing this on a quiet Sunday\./);
    assert.match(html, /Scheduled for: Sunday, October 17, 2032/);
    assert.match(html, /Recipient Privacy Notice/);
    assert.match(html, /Elena Marlow/);
    assert.doesNotMatch(html, /letter_design_key/);
  }
});

test("designs are visually distinct wrappers", () => {
  const timeless = design.renderPreview({ ...sample, design: "timeless" });
  const minimal = design.renderPreview({ ...sample, design: "minimal" });
  const romantic = design.renderPreview({ ...sample, design: "romantic" });
  const midnight = design.renderPreview({ ...sample, design: "midnight" });
  assert.match(timeless, /#f4efe4/);
  assert.match(timeless, /border:2px solid #6b5434/);
  assert.match(minimal, /#ffffff/);
  assert.match(minimal, /THE LETTER VAULT/);
  assert.match(romantic, /#fbf6f1/);
  assert.match(romantic, /#7a3040/);
  assert.match(midnight, /#10243f/);
  assert.match(midnight, /#d4bc86/);
  assert.doesNotMatch(midnight, /background-color:#ffffff/);
  assert.notEqual(timeless, minimal);
  assert.notEqual(romantic, midnight);
});

test("delivered letter hierarchy puts brand, short lead, date, then letter", () => {
  for (const item of design.DESIGNS) {
    const html = design.renderPreview({ ...sample, design: item.key });
    const brandAt = html.indexOf("THE LETTER VAULT");
    const leadAt = html.indexOf("Someone wrote this letter for you.");
    const dateAt = html.indexOf("Scheduled for: Sunday, October 17, 2032");
    const letterAt = html.indexOf("Dear Nora,");
    assert.ok(brandAt >= 0, item.key);
    assert.ok(leadAt > brandAt, item.key);
    assert.ok(dateAt > leadAt, item.key);
    assert.ok(letterAt > dateAt, item.key);
    assert.equal(html.includes("A long time ago, someone wrote you a letter"), false, item.key);
    assert.equal(html.includes("Prije mnogo vremena"), false, item.key);
  }
});

test("Croatian lead uses the short delivery intro", () => {
  const html = design.renderPreview({ ...sample, design: "timeless", lang: "hr" });
  assert.match(html, /Netko je napisao ovo pismo za tebe\./);
  assert.equal(html.includes("Prije mnogo vremena"), false);
});

test("a letter to myself omits the recipient privacy notice", () => {
  const html = design.renderPreview({ ...sample, myself: true, design: "timeless" });
  assert.match(html, /A letter\. Saved for this day\./);
  assert.equal(html.includes("WHY ARE YOU RECEIVING THIS?"), false);
});

test("Croatian privacy notice uses HR copy and keeps the sender name dynamic", () => {
  for (const item of design.DESIGNS) {
    const html = design.renderPreview({
      ...sample,
      design: item.key,
      lang: "hr",
      noticeUrl: "../privacy-safety/?lang=hr#recipient-privacy",
    });
    assert.match(html, /ZAŠTO PRIMAŠ OVO PISMO\?/, item.key);
    assert.match(html, /ODAKLE NAM TVOJI PODACI\?/, item.key);
    assert.match(html, /Obavijest o privatnosti za primatelje →/, item.key);
    assert.match(html, /pošiljatelj pisma, Elena Marlow, putem The Letter Vaulta/, item.key);
    assert.match(html, /\.\.\/privacy-safety\/\?lang=hr#recipient-privacy/, item.key);
    assert.equal(html.includes("WHY ARE YOU RECEIVING THIS?"), false, item.key);
    assert.equal(html.includes("Recipient Privacy Notice"), false, item.key);
  }
});

test("English privacy notice stays unchanged by default", () => {
  const html = design.renderPreview({ ...sample, design: "timeless" });
  assert.match(html, /WHY ARE YOU RECEIVING THIS\?/);
  assert.match(html, /SOURCE OF YOUR INFORMATION/);
  assert.match(html, /Recipient Privacy Notice →/);
  assert.equal(html.includes("ZAŠTO PRIMAŠ OVO PISMO?"), false);
});

test("recipient privacy notice path is vault-root relative from /app/", () => {
  assert.equal(
    design.privacyNoticePathForLocation("/app/"),
    "../privacy-safety/",
  );
  assert.equal(
    design.privacyNoticePathForLocation("/letter-vault/app/"),
    "../privacy-safety/",
  );
  assert.equal(
    design.privacyNoticePathForLocation("/letter-vault/"),
    "privacy-safety/",
  );
  assert.equal(
    design.defaultPrivacyNoticeUrl("hr", "/app/"),
    "../privacy-safety/?lang=hr#recipient-privacy",
  );
  assert.equal(
    design.defaultPrivacyNoticeUrl("en", "/letter-vault/"),
    "privacy-safety/?lang=en#recipient-privacy",
  );
  assert.match(
    readFileSync(join(here, "..", "privacy-safety", "index.html"), "utf8"),
    /id="recipient-privacy"/,
  );
});

test("preview escapes letter text and does not fetch", () => {
  const html = design.renderPreview({
    ...sample,
    body: '<script>alert(1)</script> "quoted"',
  });
  assert.equal(html.includes("<script>"), false);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&quot;quoted&quot;/);
  const source = readFileSync(join(here, "letter-design-preview.js"), "utf8");
  assert.equal(source.includes("fetch("), false);
  assert.equal(source.includes("XMLHttpRequest"), false);
});

test("opening line is used as written and never adds Dear", () => {
  assert.equal(
    design.composeLetterText(" My love, ", "Hello"),
    "My love,\n\nHello",
  );
  assert.equal(design.composeLetterText("Draga mama,", "Bok."), "Draga mama,\n\nBok.");
  assert.equal(design.composeLetterText("Ljubavi", "Tu sam."), "Ljubavi\n\nTu sam.");
  assert.equal(design.composeLetterText("  ", "Hello"), "Hello");
  assert.equal(design.composeLetterText("", "Hello"), "Hello");
  assert.equal(
    design.composeLetterText("My love,", "My love,\n\nYou are loved."),
    "My love,\n\nYou are loved.",
  );
  assert.doesNotMatch(design.composeLetterText("Emma", "Hello"), /^Dear /);
});

test("a free opening line is kept once for every design", () => {
  const written = "You are loved.\n\nLove, Mom";
  for (const item of design.DESIGNS) {
    const html = design.renderPreview({
      design: item.key,
      dear: "Srećo moja",
      body: written,
      deliveryAt: "2032-10-17T12:00:00.000Z",
      myself: false,
      senderName: "Elena",
    });
    const matches = html.match(/Srećo moja/g) || [];
    assert.equal(matches.length, 1, item.key);
    assert.match(html, /You are loved\./);
    assert.doesNotMatch(html, /Dear Srećo/);
  }
});

test("an empty opening line leaves the body unchanged for every design", () => {
  const written = "You are loved.\n\nLove, Mom";
  for (const item of design.DESIGNS) {
    const html = design.renderPreview({
      design: item.key,
      dear: "",
      body: written,
      deliveryAt: "2032-10-17T12:00:00.000Z",
      myself: false,
      senderName: "Elena",
    });
    assert.equal(html.includes("Dear "), false, item.key);
    assert.match(html, /You are loved\./);
  }
});

test("an opening the user already wrote in the body stays once", () => {
  const written = "My love,\n\nMy love,\n\nYou are loved.";
  assert.equal(design.composeLetterText("My love,", written), written);
});

test("seal sends the chosen design key and the draft save does not", () => {
  const sealStart = appJs.indexOf('$("btn-seal").addEventListener');
  assert.ok(sealStart > 0);
  const sealHandler = appJs.slice(sealStart, sealStart + 3200);
  const patchAt = sealHandler.indexOf('method: "PATCH"');
  const postAt = sealHandler.indexOf('"/seal"');
  assert.ok(patchAt > 0);
  assert.ok(postAt > patchAt);
  const patchSlice = sealHandler.slice(patchAt, postAt);
  const postSlice = sealHandler.slice(postAt);
  assert.equal(patchSlice.includes("letter_design_key"), false);
  assert.match(postSlice, /letter_design_key:/);
  assert.match(postSlice, /normalizeDesign\(state\.letterDesign\)/);
  assert.match(postSlice, /letter_text: text/);
  assert.match(sealHandler, /sealedLetterText\(\)/);
  assert.match(appJs, /function sealedLetterText\(\)[\s\S]*composeSealedLetterText\(dear, body\)/);
});

test("each new letter starts on Timeless and seal sends that letter's design", () => {
  const appHtml = readFileSync(join(here, "../app/index.html"), "utf8");
  assert.match(appJs, /function goWrite\(\) \{[\s\S]*?state\.letterDesign = "timeless";/);
  assert.match(appJs, /letter_design_key:/);
  assert.match(appJs, /ArrowRight/);
  assert.match(appHtml, /role="radio"/);
  assert.match(appHtml, /data-design="timeless"/);
  assert.match(appHtml, /data-design="minimal"/);
  assert.match(appHtml, /data-design="romantic"/);
  assert.match(appHtml, /data-design="midnight"/);
});

test("the Worker saves a validated design and the scheduler reads it back", () => {
  const workerSeal = readFileSync(
    join(here, "../worker/src/routes/vault.ts"),
    "utf8",
  );
  const workerVault = readFileSync(join(here, "../worker/src/db/vault.ts"), "utf8");
  const scheduler = readFileSync(
    join(here, "../worker/src/delivery/scheduler.ts"),
    "utf8",
  );
  assert.match(workerSeal, /parseLetterDesignKey\(body\.letter_design_key\)/);
  assert.match(workerSeal, /letter_design_key: designChoice\.key/);
  assert.match(workerVault, /p_letter_design_key: params\.letter_design_key \?\? null/);
  assert.match(scheduler, /letterDesignKey:/);
});
