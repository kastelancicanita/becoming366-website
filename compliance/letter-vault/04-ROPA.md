# Record of Processing Activities (ROPA)

**Controller:** A DIGITAL, obrt za usluge i izdavaštvo, vl. Anita Kaštelančić (Becoming 366 brand; The Letter Vault service)  
**Service:** The Letter Vault only  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026

---

## Controller details

| Field | Value |
|-------|-------|
| Name | A DIGITAL, obrt za usluge i izdavaštvo, vl. Anita Kaštelančić |
| Brand | Becoming 366 |
| Service | The Letter Vault |
| Contact | hello@becoming366.com |
| Business address | Sv. Martina 105, Podstrana – Sveti Martin, Croatia |
| Country | Croatia (supervisory authority: AZOP) |

---

## Processing activity 1 — Purchaser / entitlement management

| Element | Detail |
|---------|--------|
| Purpose | Provide Letter Vault access after purchase; session management; support |
| Data subjects | Purchasers (18+) |
| Categories | Email, entitlement reference, session tokens, policy acceptance metadata (`letter_vault_purchaser_policy_acceptances`, version `2026-09-v1`) |
| Recipients | Supabase; Cloudflare Workers; Resend (seal confirmations, management links, access recovery, delivery-email verification, support/ops email) |
| Retention | Active entitlement + session lifetime; auth attempts 90 days; sessions 30 days (retention cleanup job) |
| Legal basis | Contract; legitimate interest (security); legal obligation where applicable |
| Transfers | Supabase hosting: West EU (Ireland) `eu-west-1`, project `letter-vault-production` (verified 2026-09-11). Resend: primary US processing; EU SCCs / UK SCCs per Resend DPA (verified 2026-09-11 official docs). Cloudflare Workers: global network; EU SCCs / UK Addendum; US DPF per Cloudflare Customer DPA (verified 2026-09-11). See `08-PROVIDER-REGISTER.md` |

---

## Processing activity 2 — Letter storage and future delivery

| Element | Detail |
|---------|--------|
| Purpose | Store encrypted letters; schedule and execute future delivery |
| Data subjects | Purchasers; intended recipients |
| Categories | Recipient email/name; sender-selected display name (non-Myself letters, collection-shared or per-slot); delivery date/time zone; relationship/event context; encrypted ciphertext (AES-256-GCM); delivery status; attempt counts |
| Recipients | Supabase; Cloudflare Workers |
| Retention | Pending: until delivery, cancellation, or terminal failure; post-terminal: 30-day purge (`CONTENT_RETENTION_DAYS`) |
| Legal basis | Contract (purchaser); legitimate interest Art. 6(1)(f) (recipient) — see `01-LIA.md` |
| Security | Encryption at rest; master key in Cloudflare secret; **not zero-knowledge** |

---

## Processing activity 3 — Surprise delivery

| Element | Detail |
|---------|--------|
| Purpose | Deliver private future letter without pre-contacting recipient |
| Data subjects | Recipients; purchasers |
| Categories | Same as activity 2; surprise declaration audit (`letter_vault_surprise_declarations`, version `2026-09-v1`) |
| Recipients | MailerSend (recipient delivery); Cloudflare Workers; Supabase |
| Retention | Same 30-day post-terminal rule |
| Legal basis | Legitimate interest; Article 14(5)(b) for delayed individual notice — see `02-ARTICLE-14-5B-ASSESSMENT.md` (not settled law) |
| Controls | `SURPRISE_DELIVERY_ENABLED` gate; purchaser declaration; delivery-time privacy layer |

---

## Processing activity 4 — Minor recipient / guardian declaration

| Element | Detail |
|---------|--------|
| Purpose | Verify guardian attestation for minor recipients |
| Data subjects | Purchasers (guardians); minor recipients |
| Categories | `recipient_is_minor` flag in context; guardian declaration metadata (`letter_vault_minor_guardian_declarations`, version `2026-09-v1`, `scope_key`) |
| Recipients | Supabase |
| Retention | Linked to entitlement/collection lifecycle; purged with collection PII rollup when complete |
| Legal basis | Legitimate interest; guardian responsibility — **not** child consent |
| Note | Minor status explicit; not inferred from relationship labels |

---

## Processing activity 5 — Email delivery and webhooks

| Element | Detail |
|---------|--------|
| Purpose | Send delivery emails; track bounces/complaints |
| Data subjects | Purchasers; recipients |
| Categories | Email addresses; plaintext letter body at send; provider message IDs; event types |
| Recipients | Resend (purchaser operational mail; verified / non-Surprise and Myself recipient delivery); MailerSend (Surprise recipient delivery only); webhook handlers in Workers |
| Retention | Outbound rows redacted on purge (`REDACTED_OUTBOUND_EMAIL`); minimal delivery audit |
| Legal basis | Contract; legitimate interest |
| Transfers | **Resend (active at launch):** US primary processing; EU SCCs / UK SCCs (verified 2026-09-11). **Cloudflare Workers (webhooks):** per Cloudflare Customer DPA §6–7 (verified 2026-09-11). **MailerSend:** not active while Surprise OFF. See `08-PROVIDER-REGISTER.md` |

---

## Processing activity 6 — Recipient suppression and objection

| Element | Detail |
|---------|--------|
| Purpose | Honour bounces, complaints, and verified recipient objections |
| Data subjects | Recipients |
| Categories | Email (or hash after redaction); reason (`hard_bounce`, `spam_complaint`, `on_hold`, `recipient_objection`); source event |
| Recipients | Supabase |
| Retention | Minimal record while needed to prevent re-addition; email redacted to hash when no active letters |
| Legal basis | Legitimate interest; legal obligation |
| Ops routes | `/v1/production/ops/privacy/recipient-objection`, `/v1/production/ops/privacy/expedited-purge` |

---

## Processing activity 7 — Support and privacy requests

| Element | Detail |
|---------|--------|
| Purpose | Handle purchaser support and data subject requests |
| Data subjects | Purchasers; recipients |
| Categories | Correspondence content; request metadata |
| Recipients | Resend (email to hello@becoming366.com); internal handling |
| Retention | **VERIFY BEFORE PUBLIC LAUNCH** — internal retention policy for support mail |
| Legal basis | Contract; legal obligation (GDPR rights) |

---

## Processing activity 8 — Security and ops monitoring

| Element | Detail |
|---------|--------|
| Purpose | Detect failures, webhook issues, retention job failures |
| Data subjects | Minimal — operational metadata, not letter content |
| Categories | Error summaries; scheduler run stats; alert emails |
| Recipients | Resend (ops alerts); Supabase audit tables |
| Retention | Per ops/retention tables |
| Legal basis | Legitimate interest (security) |

---

## Technical and organisational measures (summary)

- Cloudflare Workers serverless runtime with secrets management
- Supabase PostgreSQL with RLS enabled; service-role access from Worker only
- AES-256-GCM envelope encryption for letter content
- Admin ops routes require production admin token
- Retention cleanup cron (when enabled)
- No letter content in ops alert templates (verified in `ops-alert.ts`)

---

## Review schedule

Review this ROPA when processing purposes, data categories, providers, retention periods, or legal bases change. Minimum annual review once live.
