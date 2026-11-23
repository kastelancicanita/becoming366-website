/**
 * Wire data-i18n on letter-vault/app/index.html (idempotent for listed patches).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "app", "index.html");
let html = fs.readFileSync(file, "utf8");

const pairs = [
  ['<p class="vault-tagline">Write today. Deliver someday.</p>', '<p class="vault-tagline" data-i18n="Write today. Deliver someday.">Write today. Deliver someday.</p>'],
  ['<h2 id="purchaser-promise-heading">A SMALL PROMISE BEFORE WE BEGIN</h2>', '<h2 id="purchaser-promise-heading" data-i18n="A SMALL PROMISE BEFORE WE BEGIN">A SMALL PROMISE BEFORE WE BEGIN</h2>'],
  ['id="btn-purchaser-promise-continue">CONTINUE →</button>', 'id="btn-purchaser-promise-continue" data-i18n="CONTINUE →">CONTINUE →</button>'],
  ['>Privacy &amp; Safety</a>', ' data-i18n="Privacy & Safety">Privacy &amp; Safety</a>'],
  ['href="../privacy-safety/#terms-of-service">Terms</a>', 'href="../privacy-safety/#terms-of-service" data-i18n="Terms">Terms</a>'],
  ['<h2 id="minor-guardian-heading">A LETTER FOR THEIR FUTURE</h2>', '<h2 id="minor-guardian-heading" data-i18n="A LETTER FOR THEIR FUTURE">A LETTER FOR THEIR FUTURE</h2>'],
  ['<p class="vault-sub">Letters for a minor can only be created by their parent or legal guardian.</p>', '<p class="vault-sub" data-i18n="Letters for a minor can only be created by their parent or legal guardian.">Letters for a minor can only be created by their parent or legal guardian.</p>'],
  ['id="btn-minor-guardian-choose-recipient">← CHOOSE A DIFFERENT RECIPIENT</button>', 'id="btn-minor-guardian-choose-recipient" data-i18n="← CHOOSE A DIFFERENT RECIPIENT">← CHOOSE A DIFFERENT RECIPIENT</button>'],
  ['id="btn-minor-guardian-continue">CONTINUE →</button>', 'id="btn-minor-guardian-continue" data-i18n="CONTINUE →">CONTINUE →</button>'],
  ['<h2 id="landing-heading">A letter can wait.</h2>', '<h2 id="landing-heading" data-i18n="A letter can wait.">A letter can wait.</h2>'],
  [`<p class="vault-sub entrance-lead">Write it now. We'll keep it safe until the day you choose.</p>`, `<p class="vault-sub entrance-lead" data-i18n="Write it now. We'll keep it safe until the day you choose.">Write it now. We'll keep it safe until the day you choose.</p>`],
  ['id="btn-choose-collection">CHOOSE A COLLECTION</button>', 'id="btn-choose-collection" data-i18n="CHOOSE A COLLECTION">CHOOSE A COLLECTION</button>'],
  ['id="btn-enter-vault">ENTER YOUR VAULT</button>', 'id="btn-enter-vault" data-i18n="ENTER YOUR VAULT">ENTER YOUR VAULT</button>'],
  ['<h2 id="packages-heading">Choose a collection</h2>', '<h2 id="packages-heading" data-i18n="Choose a collection">Choose a collection</h2>'],
  ['<p class="package-name">Single letter</p>', '<p class="package-name" data-i18n="Single letter">Single letter</p>'],
  ['<p class="package-line">One letter. Anyone you choose. Any future date.</p>', '<p class="package-line" data-i18n="One letter. Anyone you choose. Any future date.">One letter. Anyone you choose. Any future date.</p>'],
  ['data-checkout-package="single">BUY SINGLE LETTER</button>', 'data-checkout-package="single" data-i18n="BUY SINGLE LETTER">BUY SINGLE LETTER</button>'],
  ['<p class="package-name">5 Letters for the Future</p>', '<p class="package-name" data-i18n="5 Letters for the Future">5 Letters for the Future</p>'],
  ['<p class="package-line">Five letters. Anyone you choose. Any future dates. Any reason.</p>', '<p class="package-line" data-i18n="Five letters. Anyone you choose. Any future dates. Any reason.">Five letters. Anyone you choose. Any future dates. Any reason.</p>'],
  ['data-checkout-package="free_collection">BUY 5 LETTERS</button>', 'data-checkout-package="free_collection" data-i18n="BUY 5 LETTERS">BUY 5 LETTERS</button>'],
  ['id="btn-packages-enter">ENTER YOUR VAULT</button>', 'id="btn-packages-enter" data-i18n="ENTER YOUR VAULT">ENTER YOUR VAULT</button>'],
  ['data-entrance-back>← Back</button>', 'data-entrance-back data-i18n="← Back">← Back</button>'],
  ['<h2 id="entry-heading">Enter your Vault</h2>', '<h2 id="entry-heading" data-i18n="Enter your Vault">Enter your Vault</h2>'],
  ['<label for="access-code">Access code</label>', '<label for="access-code" data-i18n="Access code">Access code</label>'],
  ['<label for="purchase-email">Email used for your purchase</label>', '<label for="purchase-email" data-i18n="Email used for your purchase">Email used for your purchase</label>'],
  ['type="submit" class="btn">ENTER THE VAULT →</button>', 'type="submit" class="btn" data-i18n="ENTER THE VAULT →">ENTER THE VAULT →</button>'],
  ['id="go-recovery-request">Forgot your access code?</button>', 'id="go-recovery-request" data-i18n="Forgot your access code?">Forgot your access code?</button>'],
  ['id="go-manage">MANAGE A SEALED LETTER →</button>', 'id="go-manage" data-i18n="MANAGE A SEALED LETTER →">MANAGE A SEALED LETTER →</button>'],
  ['vault-support-open">NEED HELP? CONTACT US →</button>', 'vault-support-open" data-i18n="NEED HELP? CONTACT US →">NEED HELP? CONTACT US →</button>'],
  ['<h2 id="recovery-request-heading">Reset your access code</h2>', '<h2 id="recovery-request-heading" data-i18n="Reset your access code">Reset your access code</h2>'],
  ['id="btn-recovery-request">SEND RECOVERY INSTRUCTIONS →</button>', 'id="btn-recovery-request" data-i18n="SEND RECOVERY INSTRUCTIONS →">SEND RECOVERY INSTRUCTIONS →</button>'],
  ['id="back-entry-from-recovery">← Back to Vault entry</button>', 'id="back-entry-from-recovery" data-i18n="← Back to Vault entry">← Back to Vault entry</button>'],
  ['<h2 id="recovery-confirm-heading">Confirm access reset</h2>', '<h2 id="recovery-confirm-heading" data-i18n="Confirm access reset">Confirm access reset</h2>'],
  ['id="btn-recovery-complete">RESET MY ACCESS CODE</button>', 'id="btn-recovery-complete" data-i18n="RESET MY ACCESS CODE">RESET MY ACCESS CODE</button>'],
  ['id="back-entry-from-recovery-confirm">← Back to Vault entry</button>', 'id="back-entry-from-recovery-confirm" data-i18n="← Back to Vault entry">← Back to Vault entry</button>'],
  ['<h2 id="recovery-success-heading">Access code reset</h2>', '<h2 id="recovery-success-heading" data-i18n="Access code reset">Access code reset</h2>'],
  ['id="btn-recovery-success-entry">ENTER THE VAULT →</button>', 'id="btn-recovery-success-entry" data-i18n="ENTER THE VAULT →">ENTER THE VAULT →</button>'],
  ['<h2 id="manage-heading">Manage a sealed letter</h2>', '<h2 id="manage-heading" data-i18n="Manage a sealed letter">Manage a sealed letter</h2>'],
  ['<label for="manage-letter-id">Letter ID</label>', '<label for="manage-letter-id" data-i18n="Letter ID">Letter ID</label>'],
  ['id="back-entry">← Back to Vault entry</button>', 'id="back-entry" data-i18n="← Back to Vault entry">← Back to Vault entry</button>'],
  ['<h2 id="coll-init-heading">Your Letter Collection</h2>', '<h2 id="coll-init-heading" data-i18n="Your Letter Collection">Your Letter Collection</h2>'],
  ['id="btn-collection-init">CREATE MY COLLECTION</button>', 'id="btn-collection-init" data-i18n="CREATE MY COLLECTION">CREATE MY COLLECTION</button>'],
  ['aria-label="Language"', 'aria-label="Language" data-i18n-attr="aria-label:Language"'],
];

let n = 0;
for (const [from, to] of pairs) {
  if (html.includes(to)) continue;
  if (!html.includes(from)) {
    console.warn("MISS", from.slice(0, 70));
    continue;
  }
  html = html.replace(from, to);
  n++;
}

// Intro: replace block with data-i18n lines
const introOld = `    <p class="vault-intro" id="intro-copy">
      You're about to write something that won't arrive&nbsp;today.<br>
      Choose the moment. Write the words. Seal the&nbsp;letter.<br>
      We'll keep it safe until the day you&nbsp;chose.
    </p>`;
const introNew = `    <p class="vault-intro" id="intro-copy">
      <span data-i18n="intro.line1">You're about to write something that won't arrive today.</span><br>
      <span data-i18n="intro.line2">Choose the moment. Write the words. Seal the letter.</span><br>
      <span data-i18n="intro.line3">We'll keep it safe until the day you chose.</span>
    </p>`;
if (html.includes(introOld)) {
  html = html.replace(introOld, introNew);
  n++;
}

fs.writeFileSync(file, html);
console.log("App patches applied:", n);
