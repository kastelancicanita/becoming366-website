/**
 * One-shot helper: add data-i18n attributes to sales HTML (idempotent).
 * Run: node letter-vault/scripts/wire-sales-i18n.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = [path.join(root, "index.html"), path.join(root, "sales.html")];

/** [search snippet that must be unique, replacement] */
const patches = [
  [
    '<p class="vault-sales-kicker">A Becoming 366 creation</p>',
    '<p class="vault-sales-kicker" data-i18n="A Becoming 366 creation">A Becoming 366 creation</p>',
  ],
  [
    '<h1 id="vault-sales-title">Some words are worth waiting for.</h1>',
    '<h1 id="vault-sales-title" data-i18n="Some words are worth waiting for.">Some words are worth waiting for.</h1>',
  ],
  [
    '<p class="vault-sales-lead">The Letter Vault keeps a private letter until the day you choose. You write it now. Someone you love receives it later, by email, on the date you set.</p>',
    '<p class="vault-sales-lead" data-i18n="The Letter Vault keeps a private letter until the day you choose. You write it now. Someone you love receives it later, by email, on the date you set.">The Letter Vault keeps a private letter until the day you choose. You write it now. Someone you love receives it later, by email, on the date you set.</p>',
  ],
  [
    '>Explore the letters</a>',
    ' data-i18n="Explore the letters">Explore the letters</a>',
  ],
  [
    'alt="Cream envelopes tied with a linen ribbon and a gold wax seal"',
    'alt="Cream envelopes tied with a linen ribbon and a gold wax seal" data-i18n-attr="alt:Cream envelopes tied with a linen ribbon and a gold wax seal"',
  ],
  [
    '<h2 id="vault-sales-sample-title">Your words. Beautifully delivered.</h2>',
    '<h2 id="vault-sales-sample-title" data-i18n="Your words. Beautifully delivered.">Your words. Beautifully delivered.</h2>',
  ],
  [
    `<p class="vault-sales-sample-lead">Choose a design, write your letter, and select the day it arrives. We'll take care of the rest.</p>`,
    `<p class="vault-sales-sample-lead" data-i18n="Choose a design, write your letter, and select the day it arrives. We'll take care of the rest.">Choose a design, write your letter, and select the day it arrives. We'll take care of the rest.</p>`,
  ],
  [
    '<p class="vault-sales-sample-note">Delivered by email. Not physical mail.</p>',
    '<p class="vault-sales-sample-note" data-i18n="Delivered by email. Not physical mail.">Delivered by email. Not physical mail.</p>',
  ],
  [
    'aria-label="Letter design"',
    'aria-label="Letter design" data-i18n-attr="aria-label:Letter design"',
  ],
  [
    'data-design="timeless" aria-pressed="true">Timeless</button>',
    'data-design="timeless" aria-pressed="true" data-i18n="Timeless">Timeless</button>',
  ],
  [
    'data-design="minimal" aria-pressed="false">Minimal</button>',
    'data-design="minimal" aria-pressed="false" data-i18n="Minimal">Minimal</button>',
  ],
  [
    'data-design="romantic" aria-pressed="false">Romantic</button>',
    'data-design="romantic" aria-pressed="false" data-i18n="Romantic">Romantic</button>',
  ],
  [
    'data-design="midnight" aria-pressed="false">Midnight</button>',
    'data-design="midnight" aria-pressed="false" data-i18n="Midnight">Midnight</button>',
  ],
  [
    "<h3>Write in your own way.</h3>",
    '<h3 data-i18n="Write in your own way.">Write in your own way.</h3>',
  ],
  [
    "<strong>Up to 15,000 characters</strong>",
    '<strong data-i18n="Up to 15,000 characters">Up to 15,000 characters</strong>',
  ],
  [
    "<p>Make it as short or as detailed as you like.</p>",
    '<p data-i18n="Make it as short or as detailed as you like.">Make it as short or as detailed as you like.</p>',
  ],
  ["<strong>Any language</strong>", '<strong data-i18n="Any language">Any language</strong>'],
  [
    "<p>Write in the language that feels most natural to you.</p>",
    '<p data-i18n="Write in the language that feels most natural to you.">Write in the language that feels most natural to you.</p>',
  ],
  [
    "<strong>Emojis welcome</strong>",
    '<strong data-i18n="Emojis welcome">Emojis welcome</strong>',
  ],
  [
    "<p>Because sometimes &#10084;&#65039; says it better.</p>",
    '<p data-i18n="Because sometimes ❤️ says it better.">Because sometimes &#10084;&#65039; says it better.</p>',
  ],
  [
    '<h2 id="vault-sales-how-title">Write today. Arrive later.</h2>',
    '<h2 id="vault-sales-how-title" data-i18n="Write today. Arrive later.">Write today. Arrive later.</h2>',
  ],
  [
    '<p class="vault-sales-how-lead">Three quiet steps. No account to build, and no letter sent before its day.</p>',
    '<p class="vault-sales-how-lead" data-i18n="Three quiet steps. No account to build, and no letter sent before its day.">Three quiet steps. No account to build, and no letter sent before its day.</p>',
  ],
  ["<h3>Write the letter</h3>", '<h3 data-i18n="Write the letter">Write the letter</h3>'],
  [
    "<p>In your own words, to anyone you choose. One letter, or five.</p>",
    '<p data-i18n="In your own words, to anyone you choose. One letter, or five.">In your own words, to anyone you choose. One letter, or five.</p>',
  ],
  ["<h3>Choose the day</h3>", '<h3 data-i18n="Choose the day">Choose the day</h3>'],
  [
    "<p>A birthday, an anniversary, or a date that belongs only to the two of you.</p>",
    '<p data-i18n="A birthday, an anniversary, or a date that belongs only to the two of you.">A birthday, an anniversary, or a date that belongs only to the two of you.</p>',
  ],
  ["<h3>We deliver it</h3>", '<h3 data-i18n="We deliver it">We deliver it</h3>'],
  [
    "<p>The Letter Vault holds the letter and sends it by email when that day arrives.</p>",
    '<p data-i18n="The Letter Vault holds the letter and sends it by email when that day arrives.">The Letter Vault holds the letter and sends it by email when that day arrives.</p>',
  ],
  [
    '<h2 id="vault-sales-moments-title">For the days that are not here yet</h2>',
    '<h2 id="vault-sales-moments-title" data-i18n="For the days that are not here yet">For the days that are not here yet</h2>',
  ],
  [
    '<p class="vault-sales-moments-lead">A few reasons to write.</p>',
    '<p class="vault-sales-moments-lead" data-i18n="A few reasons to write.">A few reasons to write.</p>',
  ],
  ["<h3>A child</h3>", '<h3 data-i18n="A child">A child</h3>'],
  [
    "<p>For the year they turn eighteen, or a birthday you want your words to reach.</p>",
    '<p data-i18n="For the year they turn eighteen, or a birthday you want your words to reach.">For the year they turn eighteen, or a birthday you want your words to reach.</p>',
  ],
  ["<h3>Someone you love</h3>", '<h3 data-i18n="Someone you love">Someone you love</h3>'],
  [
    "<p>An anniversary, a first day in a new place, or a date only the two of you know.</p>",
    '<p data-i18n="An anniversary, a first day in a new place, or a date only the two of you know.">An anniversary, a first day in a new place, or a date only the two of you know.</p>',
  ],
  ["<h3>A friend</h3>", '<h3 data-i18n="A friend">A friend</h3>'],
  [
    "<p>The week they move, start a new job, or could use a letter from you.</p>",
    '<p data-i18n="The week they move, start a new job, or could use a letter from you.">The week they move, start a new job, or could use a letter from you.</p>',
  ],
  ["<h3>Your future self</h3>", '<h3 data-i18n="Your future self">Your future self</h3>'],
  [
    "<p>Next year, or five years from now. A few lines about what you hope you still remember.</p>",
    '<p data-i18n="Next year, or five years from now. A few lines about what you hope you still remember.">Next year, or five years from now. A few lines about what you hope you still remember.</p>',
  ],
  [
    '<h2 id="vault-sales-products-title">Two ways to begin</h2>',
    '<h2 id="vault-sales-products-title" data-i18n="Two ways to begin">Two ways to begin</h2>',
  ],
  [
    '<p class="vault-sales-products-lead">Digital letters, delivered by email on a future date you choose. The price includes every letter design. After payment, your access code arrives by email.</p>',
    '<p class="vault-sales-products-lead" data-i18n="Digital letters, delivered by email on a future date you choose. The price includes every letter design. After payment, your access code arrives by email.">Digital letters, delivered by email on a future date you choose. The price includes every letter design. After payment, your access code arrives by email.</p>',
  ],
  [
    '<p class="vault-sales-prebuy-copy">The Letter Vault is a <strong>digital service</strong> sold directly on becoming366.com (not an Etsy download). After payment, we email your access code so you can enter the Vault. Requesting that the service begin immediately lets us send your access credentials; it does <strong>not</strong>, by itself, remove your withdrawal terms. If you withdraw within 14 days of purchase, we refund 100% of what you paid (no deduction for partial use), manually through Stripe. After that period we do not offer voluntary change-of-mind refunds; other statutory rights remain. See our <a href="../terms.html">Terms &amp; Conditions</a>, <a href="../refund-policy.html">Refund &amp; Digital Products Policy</a>, and <a href="contract-withdrawal.html">Withdraw from this contract</a>.</p>',
    '<p class="vault-sales-prebuy-copy" data-i18n-html="sales.prebuy">The Letter Vault is a <strong>digital service</strong> sold directly on becoming366.com (not an Etsy download). After payment, we email your access code so you can enter the Vault. Requesting that the service begin immediately lets us send your access credentials; it does <strong>not</strong>, by itself, remove your withdrawal terms. If you withdraw within 14 days of purchase, we refund 100% of what you paid (no deduction for partial use), manually through Stripe. After that period we do not offer voluntary change-of-mind refunds; other statutory rights remain. See our <a href="../terms.html">Terms &amp; Conditions</a>, <a href="../refund-policy.html">Refund &amp; Digital Products Policy</a>, and <a href="contract-withdrawal.html">Withdraw from this contract</a>.</p>',
  ],
  [
    "<span>I request that The Letter Vault service begin immediately after my purchase (access credentials sent by email).</span>",
    '<span data-i18n="I request that The Letter Vault service begin immediately after my purchase (access credentials sent by email).">I request that The Letter Vault service begin immediately after my purchase (access credentials sent by email).</span>',
  ],
  [
    'alt="A single cream envelope with a gold wax seal"',
    'alt="A single cream envelope with a gold wax seal" data-i18n-attr="alt:A single cream envelope with a gold wax seal"',
  ],
  ["<h3>Single Letter</h3>", '<h3 data-i18n="Single Letter">Single Letter</h3>'],
  [
    "<p>One letter. Anyone you choose. Any future date.</p>",
    '<p data-i18n="One letter. Anyone you choose. Any future date.">One letter. Anyone you choose. Any future date.</p>',
  ],
  [
    ">Buy single letter</button>",
    ' data-i18n="Buy single letter">Buy single letter</button>',
  ],
  [
    'alt="A stack of cream envelopes tied with a gold ribbon"',
    'alt="A stack of cream envelopes tied with a gold ribbon" data-i18n-attr="alt:A stack of cream envelopes tied with a gold ribbon"',
  ],
  [
    "<h3>5 Letters for the Future</h3>",
    '<h3 data-i18n="5 Letters for the Future">5 Letters for the Future</h3>',
  ],
  [
    "<p>Five letters. Anyone you choose. Any future dates. Any reason.</p>",
    '<p data-i18n="Five letters. Anyone you choose. Any future dates. Any reason.">Five letters. Anyone you choose. Any future dates. Any reason.</p>',
  ],
  [">Buy 5 letters</button>", ' data-i18n="Buy 5 letters">Buy 5 letters</button>'],
  [
    ">Already have a Vault? Sign in</a>",
    ' data-i18n="Already have a Vault? Sign in">Already have a Vault? Sign in</a>',
  ],
  [
    '<h2 id="vault-sales-faq-title">Before you begin</h2>',
    '<h2 id="vault-sales-faq-title" data-i18n="Before you begin">Before you begin</h2>',
  ],
  [
    "<summary>How is the letter delivered?</summary>",
    '<summary data-i18n="How is the letter delivered?">How is the letter delivered?</summary>',
  ],
  [
    "<p>By email, on the date you choose. The Letter Vault does not send paper post. The person receives the letter at the email address you give.</p>",
    '<p data-i18n="By email, on the date you choose. The Letter Vault does not send paper post. The person receives the letter at the email address you give.">By email, on the date you choose. The Letter Vault does not send paper post. The person receives the letter at the email address you give.</p>',
  ],
  [
    "<summary>Can I choose any date?</summary>",
    '<summary data-i18n="Can I choose any date?">Can I choose any date?</summary>',
  ],
  [
    "<p>Yes. Any future date. With five letters, each one can have its own day, its own person, and its own address. You can also set the same calendar date, one year apart, and change any of them before you seal the letter.</p>",
    '<p data-i18n="Yes. Any future date. With five letters, each one can have its own day, its own person, and its own address. You can also set the same calendar date, one year apart, and change any of them before you seal the letter.">Yes. Any future date. With five letters, each one can have its own day, its own person, and its own address. You can also set the same calendar date, one year apart, and change any of them before you seal the letter.</p>',
  ],
  [
    "<summary>How do I come back to my letters?</summary>",
    '<summary data-i18n="How do I come back to my letters?">How do I come back to my letters?</summary>',
  ],
  [
    "<p>After payment, an access code arrives by email. You return to The Letter Vault and enter with that code and the same email address. The payment page does not open your Vault, and it does not show the code.</p>",
    '<p data-i18n="After payment, an access code arrives by email. You return to The Letter Vault and enter with that code and the same email address. The payment page does not open your Vault, and it does not show the code.</p>',
  ],
  [
    "<summary>Can I change the delivery address?</summary>",
    '<summary data-i18n="Can I change the delivery address?">Can I change the delivery address?</summary>',
  ],
  [
    "<p>Yes. You can add or change the delivery email later, including after a letter is sealed. The words stay sealed.</p>",
    '<p data-i18n="Yes. You can add or change the delivery email later, including after a letter is sealed. The words stay sealed.</p>',
  ],
  [
    "<p>The Letter Vault is a Becoming 366 creation.</p>",
    '<p data-i18n="The Letter Vault is a Becoming 366 creation.">The Letter Vault is a Becoming 366 creation.</p>',
  ],
  [
    '<p class="footer-copy">&copy; 2026 Becoming 366. All rights reserved.</p>',
    '<p class="footer-copy" data-i18n="© 2026 Becoming 366. All rights reserved.">&copy; 2026 Becoming 366. All rights reserved.</p>',
  ],
];

const navLinkPatches = [
  [">Home</a>", ' data-i18n="Home">Home</a>'],
  [">Journal</a>", ' data-i18n="Journal">Journal</a>'],
  [">About</a>", ' data-i18n="About">About</a>'],
  [">Join the Letter</a>", ' data-i18n="Join the Letter">Join the Letter</a>'],
  [">Privacy Policy</a>", ' data-i18n="Privacy Policy">Privacy Policy</a>'],
  [
    ">Terms &amp; Conditions</a>",
    ' data-i18n="Terms & Conditions">Terms &amp; Conditions</a>',
  ],
  [">Cookie Policy</a>", ' data-i18n="Cookie Policy">Cookie Policy</a>'],
  [
    ">Refund &amp; Digital Products Policy</a>",
    ' data-i18n="Refund & Digital Products Policy">Refund &amp; Digital Products Policy</a>',
  ],
  [
    ">Letter Vault Privacy &amp; Safety</a>",
    ' data-i18n="Letter Vault Privacy & Safety">Letter Vault Privacy &amp; Safety</a>',
  ],
  [
    ">Withdraw from this contract</a>",
    ' data-i18n="Withdraw from this contract">Withdraw from this contract</a>',
  ],
];

function applyOnce(html, from, to) {
  if (html.includes('data-i18n=') && to.includes("data-i18n=") && html.includes(to)) {
    return html;
  }
  if (!html.includes(from)) {
    console.warn("MISSING:", from.slice(0, 80));
    return html;
  }
  // Avoid re-applying if already wired for this exact target
  if (html.includes(to)) return html;
  return html.replace(from, to);
}

for (const file of files) {
  let html = fs.readFileSync(file, "utf8");
  for (const [from, to] of patches) {
    html = applyOnce(html, from, to);
  }
  // Nav/footer: replace all occurrences
  for (const [from, to] of navLinkPatches) {
    if (html.includes(to)) continue;
    html = html.split(from).join(to);
  }
  // aria-label Open menu
  if (!html.includes('data-i18n-attr="aria-label:Open menu"')) {
    html = html.replace(
      'aria-label="Open menu"',
      'aria-label="Open menu" data-i18n-attr="aria-label:Open menu"',
    );
  }
  if (!html.includes('data-i18n-attr="aria-label:Language"')) {
    html = html.replace(
      'aria-label="Language"',
      'aria-label="Language" data-i18n-attr="aria-label:Language"',
    );
  }
  if (!html.includes('data-i18n-attr="aria-label:Becoming 366 home"')) {
    html = html.replace(
      'aria-label="Becoming 366 home"',
      'aria-label="Becoming 366 home" data-i18n-attr="aria-label:Becoming 366 home"',
    );
  }
  // Sign-in links need lang-aware href — mark class for lv-i18n
  html = html.replaceAll(
    'href="/letter-vault/app/#enter"',
    'href="/letter-vault/app/#enter" data-lv-lang-href',
  );
  fs.writeFileSync(file, html);
  console.log("Wired", path.basename(file));
}
