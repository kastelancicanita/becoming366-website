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
const indexHtml = readFileSync(join(here, "../index.html"), "utf8");
const MAX = 15000;

function charCount(text) {
  return [...text].length;
}

function sealed(opening, body) {
  return design.composeLetterText(opening, body);
}

test("plain text, spaces, and line breaks count as one each", () => {
  const body = "a b\nc";
  assert.equal(charCount(body), 5);
  assert.equal(sealed("", body), body);
  assert.equal(charCount(sealed("", body)), 5);
});

test("a free opening line is included and is not repeated", () => {
  const withOpening = sealed("My love,", "Hello");
  assert.equal(withOpening, "My love,\n\nHello");
  assert.equal(
    charCount(withOpening),
    charCount("My love,\n\n") + charCount("Hello"),
  );
  const already = "My love,\n\nHello";
  assert.equal(sealed("My love,", already), already);
  assert.equal(charCount(sealed("My love,", already)), charCount(already));
  assert.equal(sealed("   ", "Hello"), "Hello");
  assert.equal(sealed("", "Hello"), "Hello");
});

test("a full body plus an opening line is over the seal limit", () => {
  const body = "a".repeat(MAX);
  assert.equal(charCount(body), MAX);
  const sealedText = sealed("My love,", body);
  assert.equal(sealedText.startsWith("My love,\n\n"), true);
  assert.equal(charCount(sealedText) > MAX, true);
  const room = MAX - charCount("My love,\n\n");
  const fits = sealed("My love,", "a".repeat(room));
  assert.equal(charCount(fits), MAX);
  assert.equal(charCount(fits + "a") > MAX, true);
});

test("emoji count as unicode code points, matching the seal limit", () => {
  assert.equal(charCount("💌"), 1);
  assert.equal(charCount("a 💌 b"), 5);
  assert.equal(charCount("💌".repeat(MAX)), MAX);
  assert.equal(charCount("💌".repeat(MAX + 1)) > MAX, true);
  const withOpening = sealed(
    "My love,",
    "💌".repeat(MAX - charCount("My love,\n\n")),
  );
  assert.equal(charCount(withOpening), MAX);
  assert.equal([... "❤️"].length, 2);
});

test("languages and emoji survive composition and the letter preview", () => {
  const body = "čćžšđ\nПривет 你好 こんにちは مرحبا\n💌🎂 ❤️";
  const text = sealed("Draga mama,", body);
  assert.equal(text, "Draga mama,\n\n" + body);
  const html = design.renderPreview({
    design: "timeless",
    dear: "Draga mama,",
    body,
    deliveryAt: "2034-06-15T12:00:00.000Z",
    senderName: "Anna",
  });
  assert.match(html, /Draga mama,/);
  assert.match(html, /čćžšđ/);
  assert.match(html, /Привет/);
  assert.match(html, /你好/);
  assert.match(html, /こんにちは/);
  assert.match(html, /مرحبا/);
  assert.match(html, /💌🎂/);
  assert.match(html, /❤️/);
  assert.doesNotMatch(html, /Dear Draga/);
  const encoded = new TextEncoder().encode(text);
  assert.equal(new TextDecoder().decode(encoded), text);
});

test("the write form offers a free optional opening line", () => {
  assert.match(indexHtml, /Opening line \(optional\)/);
  assert.doesNotMatch(indexHtml, /Dear ________,/);
  assert.match(appJs, /composeLetterText\(dear, body\)/);
  assert.doesNotMatch(appJs, /return "Dear " \+ name/);
  assert.match(
    appJs,
    /state\.recipient = slot\.recipient_context\.relationship;\s*state\.dearLine = "";/,
  );
});

test("the app counts and blocks the sealed letter, not the body alone", () => {
  const counter = appJs.slice(
    appJs.indexOf("function updateCharCount()"),
    appJs.indexOf("function updateCharCount()") + 400,
  );
  assert.match(counter, /sealedLetterCharCount\(\)/);
  assert.match(counter, /continueBtn\.disabled = over/);
  const review = appJs.slice(
    appJs.indexOf('$("btn-to-review").addEventListener'),
    appJs.indexOf('$("btn-to-review").addEventListener') + 280,
  );
  assert.match(review, /sealedLetterCharCount\(\) > LvDraft\.MAX_CHARS/);
  const sealStart = appJs.indexOf('$("btn-seal").addEventListener');
  const seal = appJs.slice(sealStart, sealStart + 900);
  assert.match(seal, /const text = sealedLetterText\(\)/);
  assert.match(seal, /LvDraft\.charCount\(text\) > LvDraft\.MAX_CHARS/);
  assert.match(appJs, /letter_text: text/);
  assert.equal(appJs.includes("MAX_CHARS: 20000"), false);
});
