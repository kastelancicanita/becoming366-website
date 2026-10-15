# Data Protection Impact Assessment (DPIA)

**Service:** The Letter Vault  
**Controller:** A DIGITAL, trading as Becoming 366  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026  
**Related documents:** `01-LIA.md`, `02-ARTICLE-14-5B-ASSESSMENT.md`, `05-RETENTION-SCHEDULE.md`

---

## 1. Processing description

The Letter Vault allows purchasers (18+) to write private letters, seal them (encrypted at rest in Supabase via Cloudflare Workers), and schedule future email delivery. Recipients may be the purchaser (myself) or another person (other/Surprise).

**Infrastructure (verified from repo):**

| Component | Role |
|-----------|------|
| Cloudflare Workers | API runtime, scheduling, encryption/decryption, webhooks |
| Supabase (PostgreSQL) | Entitlements, letters, collections, audit, suppression |
| Resend | Purchaser operational mail (seal confirmations, management, access recovery, delivery-email verification, support, ops alerts); verified / non-Surprise and Myself recipient delivery (plaintext letter body at send) |
| MailerSend | Surprise recipient delivery email only (`SURPRISE_DELIVERY_ENABLED` gate — currently OFF in production) |

**Policy audit versions:** purchaser `2026-09-v1`, surprise declaration `2026-09-v1`, minor guardian `2026-09-v1`.

---

## 2. Necessity and proportionality

Processing is necessary to deliver the contracted future-letter service. Proportionality measures include data minimisation, encryption at rest, 30-day post-terminal deletion, recipient objection path, and purpose limitation (no ads/profiling/AI training on letter content).

---

## 3. Risk register

### R1 — Delayed recipient awareness (Surprise)

| Field | Detail |
|-------|--------|
| Description | Recipients may not know data exists until delivery date |
| Likelihood | Inherent to Surprise product option |
| Severity | Medium–High |
| Mitigations | Public Recipient Privacy notice; delivery-time privacy layer; objection rights; narrow 14(5)(b) position with legal review (`02-ARTICLE-14-5B-ASSESSMENT.md`) |
| Residual risk | **Medium** — legal uncertainty not eliminated |

### R2 — Long-term retention (pending letters)

| Field | Detail |
|-------|--------|
| Description | Letters may remain stored for months or years until delivery date |
| Likelihood | Expected for future-delivery product |
| Severity | Medium |
| Mitigations | Encryption at rest; access controls; cancellation; recipient objection + expedited purge |
| Residual risk | **Medium** — duration is product-essential |

### R3 — Highly personal correspondence

| Field | Detail |
|-------|--------|
| Description | Letter body may contain intimate personal content |
| Likelihood | High (by design) |
| Severity | High if misdirected or breached |
| Mitigations | Encryption at rest; no admin dashboard display of plaintext; 30-day purge; content rules in public policy |
| Residual risk | **Medium** — content chosen by purchaser |

### R4 — Minors (separate branch)

| Field | Detail |
|-------|--------|
| Description | Letters may be addressed to children |
| Likelihood | Supported use case |
| Severity | High |
| Mitigations | Explicit `recipient_is_minor` flag; guardian declaration `2026-09-v1` with `scope_key`; no ID/birthdate collection; child rights preserved |
| Residual risk | **Medium** — guardian attestation only, not verified identity documents |

### R5 — Sensitive / third-party content in letters

| Field | Detail |
|-------|--------|
| Description | Purchasers may include Article 9-type or third-party data without lawful basis |
| Likelihood | Possible (user-generated content) |
| Severity | High |
| Mitigations | Public Letter Content Rules; no automated ad/profiling scanning; proportionate action on valid complaints |
| Residual risk | **Medium–High** — no pre-send content moderation in repo |

### R6 — Provider / plaintext delivery

| Field | Detail |
|-------|--------|
| Description | Email providers receive plaintext letter body for delivery |
| Likelihood | Certain at send time |
| Severity | High |
| Mitigations | Selected providers only; webhook signature verification; separate MailerSend subdomain for Surprise (per wrangler comments) |
| Residual risk | **Medium** — provider trust required; active launch processor DPA/subprocessor/transfer terms documented in `08-PROVIDER-REGISTER.md` (2026-09-11) |

### R7 — Wrong address

| Field | Detail |
|-------|--------|
| Description | Letter delivered to unintended recipient |
| Likelihood | Low–Medium |
| Severity | High |
| Mitigations | Purchaser verification flows where product supports; bounce handling; suppression on complaints |
| Residual risk | **Medium**

### R8 — Abuse / harassment

| Field | Detail |
|-------|--------|
| Description | Service misused for stalking, threats, or unwanted contact |
| Likelihood | Low but impactful |
| Severity | High |
| Mitigations | Surprise declaration; prohibited-use lists; recipient objection; support contact; ops alerts |
| Residual risk | **Medium** — cannot prevent all misuse pre-delivery |

### R9 — Key / security compromise

| Field | Detail |
|-------|--------|
| Description | Master key or service-role credential exposure |
| Likelihood | Low |
| Severity | Critical |
| Mitigations | `LETTER_VAULT_MASTER_KEY_V1` as Cloudflare secret; AES-256-GCM envelope; admin token for ops routes; ops alert on failures |
| Residual risk | **Low–Medium** — not zero-knowledge; operators can decrypt for delivery |

### R10 — Business continuity

| Field | Detail |
|-------|--------|
| Description | Service discontinuation during long pending retention |
| Likelihood | Low over short term; non-zero over years |
| Severity | High (emotional/product trust) |
| Mitigations | Public Terms clause on discontinuation; backups managed separately; operational measures documented |
| Residual risk | **Medium** — no perpetual operation guarantee |

### R11 — Rights impairment

| Field | Detail |
|-------|--------|
| Description | Recipients cannot easily exercise rights before awareness |
| Likelihood | Medium for Surprise |
| Severity | Medium |
| Mitigations | Public notice; pre-delivery contact channel; verified objection workflow |
| Residual risk | **Low–Medium** with implemented ops path |

---

## 4. Mitigations already implemented (summary)

- AES-256-GCM encryption at rest — **not zero-knowledge**
- 30-day purge after delivery / cancel / terminal failure
- Retention cleanup cron (`RETENTION_CLEANUP_ENABLED`)
- Recipient objection admin route + expedited purge + suppression
- Purchaser policy and Surprise/minor declarations with version audit
- Explicit minor status (not relationship inference)
- Delivery email privacy layer (non-myself only)
- No marketing/tracking in delivery emails
- Webhook-driven bounce/complaint suppression

---

## 5. Residual risks not marked as eliminated

- Article 14(5)(b) legal uncertainty for Surprise
- Purchaser-entered sensitive/special-category content without separate Article 9 basis
- Plaintext exposure to email providers at delivery
- Long pending retention window
- Active launch provider DPA and international transfer details — documented in `08-PROVIDER-REGISTER.md` (2026-09-11). MailerSend transfers not active while Surprise OFF

---

## 6. Consultation

| Stakeholder | Status |
|-------------|--------|
| Data subjects (recipients) | Public Recipient Privacy notice published |
| DPO / legal counsel | **VERIFY BEFORE PUBLIC LAUNCH** — formal sign-off pending |
| Processors | Provider register in `08-PROVIDER-REGISTER.md` |

---

## 7. Review triggers

- Production Surprise enable
- New data categories or product features
- Security incident
- Significant objection/complaint volume
- Provider or hosting region change
- Retention rule change
- Policy version bump

---

## 8. Decision

DPIA completed for current Letter Vault implementation. **Proceed to launch only after** legal review of Article 14(5)(b) position, provider DPA verification, and business address/identifier completion in public Terms.

**Approver:** _[internal sign-off required]_
