# Legitimate Interest Assessment (LIA)

**Service:** The Letter Vault  
**Controller:** A DIGITAL, trading as Becoming 366  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026  
**Policy versions referenced:** purchaser policy `2026-09-v1`, surprise declaration `2026-09-v1`, minor guardian declaration `2026-09-v1`

---

## 1. Purpose and scope

This LIA documents the legitimate-interest basis (Article 6(1)(f) GDPR) for processing recipient personal data that is **not obtained directly from the recipient** when a purchaser arranges future private correspondence through The Letter Vault.

This assessment covers:

- ordinary recipient contact and delivery metadata;
- encrypted letter content relating to the recipient;
- Surprise delivery processing (with Article 14(5)(b) assessed separately in `02-ARTICLE-14-5B-ASSESSMENT.md`).

---

## 2. Processing activity

| Element | Detail |
|---------|--------|
| Data subjects | Intended recipients of Letter Vault letters |
| Data categories | Email address; optional name; delivery date/time zone; limited relationship or event context; encrypted letter content; delivery status |
| Source | Purchaser (sender) who states they personally know the recipient |
| Purpose | Store and deliver a private future letter at the sender-selected date |
| Recipients / processors | Cloudflare Workers (application runtime); Supabase (database); Resend (purchaser operational mail and verified / non-Surprise / Myself recipient delivery); MailerSend (Surprise recipient delivery only) |

---

## 3. Legitimate interest identified

**Purchaser interest:** arranging a private, timed personal communication with someone they personally know.

**Controller interest:** securely providing the requested private delivery service the purchaser paid for or was entitled to use.

These interests are limited to **one-to-one personal correspondence**, not marketing, bulk outreach, or commercial prospecting.

---

## 4. Necessity

Processing recipient data is necessary because:

- an email address (and optionally a name) is required to route delivery;
- a future delivery date and scheduling metadata are core to the product;
- encrypted letter content must be stored until delivery;
- delivery status, bounce, and complaint handling require recipient-linked operational records.

Less intrusive alternatives (e.g. requiring recipient opt-in before any letter can be created) would prevent the core product function the purchaser requested and would not allow genuine surprise future correspondence.

Data minimisation measures in implementation:

- no recipient accounts;
- no advertising or behavioural profiling of recipients;
- no use of letter content for AI training or marketing;
- explicit purchaser declarations (`2026-09-v1`) restricting Surprise use to personal one-to-one communication;
- 30-day purge of letter content and unnecessary recipient PII after delivery, cancellation, or terminal failure (`CONTENT_RETENTION_DAYS = 30` in `retention-anchors.ts`).

---

## 5. Balancing test — recipient expectations

### Factors weighing in favour of processing

- The communication is intended to be private and personal, not promotional.
- The purchaser declares they personally know the recipient (Surprise declaration `2026-09-v1`).
- Recipients receive privacy information at delivery (non-myself variant) and can access a public Recipient Privacy Notice (`/privacy-safety/#recipient-privacy`).
- Recipients may object before delivery; verified objections trigger cancellation, expedited purge, and suppression (`processVerifiedRecipientObjection`, production route `/v1/production/ops/privacy/recipient-objection`).
- Surprise delivery is gated and narrowly scoped; production Surprise remains disabled until explicit launch enable (`SURPRISE_DELIVERY_ENABLED`).

### Factors weighing against / risks to recipients

- Recipients do not consent in advance to being contacted.
- A wrong email address could disclose private content to the wrong person.
- Long retention periods (pending letters) increase exposure window.
- Letter content may include highly personal or sensitive information entered by the purchaser.
- Email delivery requires plaintext transmission to the email provider at send time.

### Mitigations implemented

| Safeguard | Implementation reference |
|-----------|---------------------------|
| Encryption at rest | AES-256-GCM envelope encryption (`crypto/envelope.ts`); **not zero-knowledge** — systems decrypt for delivery |
| Access controls | Production admin routes require `requireProductionAdmin`; service-role Supabase access |
| Purpose limitation | No marketing pixels, tracking, or promotional CTAs in delivery emails (verified in tests) |
| Recipient objection | Admin route + expedited purge (`purgeLetterContent` with `force: true`) + suppression (`recipient_objection` reason) |
| Retention limits | 30-day post-terminal purge; cron cleanup job (`runRetentionCleanupJob`) |
| Abuse restrictions | Surprise declaration text; blocked use categories in public policy |
| Minor branch | Separate explicit `recipient_is_minor` flag + guardian declaration scoped by `scope_key` (not inferred from relationship labels) |

---

## 6. Surprise delivery — interaction with this LIA

Surprise delivery adds **delayed individual notice** to recipients. The Article 6(1)(f) balancing above still applies to the underlying processing, but **Article 14 individual notice timing** for Surprise is addressed under Article 14(5)(b) in the separate assessment. This LIA does not treat Article 14(5)(b) as eliminating the need for ongoing review.

---

## 7. Children / minor recipients — separate branch

Minor recipients are handled as a distinct branch:

- Minor status requires explicit purchaser selection (`recipient_is_minor`), not inference from "My daughter" / "My son" labels.
- Guardian declaration version `2026-09-v1` required; audit stored in `letter_vault_minor_guardian_declarations` with `scope_key` (`collection_shared` or `slot:{uuid}`).
- Declaration is **not** treated as consent from the child.
- Child's independent privacy rights remain applicable.

---

## 8. Residual risks (not eliminated)

- Legal uncertainty around Article 14(5)(b) for Surprise delivery — see `02-ARTICLE-14-5B-ASSESSMENT.md`.
- Plaintext exposure to MailerSend/Resend at delivery time.
- Purchaser-supplied wrong recipient email.
- Purchaser may include unlawful or sensitive third-party content despite policy rules.
- Active launch processors (Cloudflare, Supabase, Resend): DPA, subprocessor lists, and transfer mechanisms documented in `08-PROVIDER-REGISTER.md` (verified 2026-09-11 from official provider documentation).

---

## 9. Review triggers

Re-assess this LIA when:

- Surprise delivery is enabled in production (`SURPRISE_DELIVERY_ENABLED=true`);
- policy version identifiers change (`2026-09-v1` or successors);
- a supervisory authority inquiry, complaint pattern, or recipient objection trend emerges;
- provider stack changes (new email provider, database region, or subprocessor);
- product scope expands beyond one-to-one personal correspondence;
- minor-recipient flows or guardian declaration requirements change;
- retention period or purge logic changes from 30 days.

---

## 10. Decision

**Outcome:** Legitimate interest under Article 6(1)(f) is documented as the primary basis for ordinary recipient processing, subject to the safeguards above and ongoing review.

**Approver:** _[internal sign-off required before public launch]_  
**Next review date:** _[schedule at launch]_
