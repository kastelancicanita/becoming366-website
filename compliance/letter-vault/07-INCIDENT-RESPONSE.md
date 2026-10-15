# Incident Response Procedure

**Service:** The Letter Vault  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026

---

## 1. Scope

This procedure covers personal data breaches and security incidents affecting The Letter Vault, including:

- unauthorised access to Supabase letter data or master key
- Cloudflare Worker secret compromise
- Email provider webhook or API abuse
- Misdelivery to wrong recipient
- Failure of retention purge or objection workflow
- Ops alert signals from production

---

## 2. Roles

| Role | Responsibility |
|------|----------------|
| Incident lead | Coordinate containment, assessment, notification |
| Technical | Cloudflare/Supabase/Worker investigation |
| Privacy | GDPR breach assessment, AZOP notification if required |
| Support | User communication via hello@becoming366.com |

**VERIFY BEFORE PUBLIC LAUNCH** — assign named individuals and 24/7 contact tree.

---

## 3. Detection sources

| Source | Signal |
|--------|--------|
| Ops alerts (Resend) | Scheduler failure, webhook misconfiguration, retention cleanup failure |
| Provider webhooks | Bounce/complaint spikes |
| Support inbox | Recipient reports misdelivery, objection failures |
| Manual discovery | Admin audit, deployment error |

Ops alert templates explicitly exclude letter content, access codes, and encryption keys (`ops-alert.ts`).

---

## 4. Classification

| Severity | Examples |
|----------|----------|
| Critical | Master key or service-role key exposed; bulk plaintext leak |
| High | Single letter misdelivered; failed purge leaving content past due date |
| Medium | Webhook signature failure; temporary provider outage |
| Low | Staging-only test incident |

Consider confidentiality of encrypted letter content, recipient email, and delivery timing.

---

## 5. Containment steps

### Credential compromise

1. Rotate affected Cloudflare secrets immediately:
   - `LETTER_VAULT_MASTER_KEY_V1` — **high impact**; may require re-encryption strategy
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `LETTER_VAULT_STAGING_ADMIN_TOKEN` / production admin token
   - `RESEND_API_KEY`, `MAILERSEND_API_TOKEN`, webhook secrets
2. Revoke active admin sessions if applicable.
3. Review Supabase access logs — **VERIFY BEFORE PUBLIC LAUNCH** (logging availability).

### Misdelivery

1. Identify letter ID and status in Supabase.
2. Do not attempt to recall delivered email from provider.
3. Purge remaining content if appropriate (`expedited-purge`).
4. Apply suppression if recipient requests.

### Failed retention

1. Check `letter_vault_retention_runs` for errors.
2. Re-run cleanup or manual purge.
3. Investigate `RETENTION_CLEANUP_ENABLED` and cron health.

### Recipient objection failure

1. Verify support completed manual verification.
2. Re-run `/v1/production/ops/privacy/recipient-objection`.
3. Confirm suppression row created.

---

## 6. Breach assessment (GDPR Art. 33/34)

Document:

- nature of breach
- categories and approximate number of data subjects
- likely consequences
- measures taken

**Not encrypted end-to-end** — if master key compromised, encrypted-at-rest content may be readable. Assess accordingly.

Notify AZOP within 72 hours if risk to rights and freedoms. Notify data subjects without undue delay if high risk.

**VERIFY BEFORE PUBLIC LAUNCH** — formal breach notification templates and legal sign-off process.

---

## 7. Provider incidents

| Provider | Contact / status |
|----------|------------------|
| Cloudflare | **VERIFY BEFORE PUBLIC LAUNCH** — account contacts, status page |
| Supabase | **VERIFY BEFORE PUBLIC LAUNCH** — DPA breach notification clause |
| Resend | **VERIFY BEFORE PUBLIC LAUNCH** |
| MailerSend | **VERIFY BEFORE PUBLIC LAUNCH** |

---

## 8. Post-incident

- Root cause analysis
- Update DPIA/LIA if risk profile changed
- Entry in `09-COMPLIANCE-REVIEW-LOG.md`
- Patch deployment if code fix required
- Do **not** deploy to production without explicit approval per project conventions

---

## 9. Prohibited in incident communications

Do not claim:

- zero-knowledge storage
- end-to-end encryption
- guaranteed delivery
- that delivered email can be recalled

---

## 10. Review triggers

- Any Critical/High incident
- New provider added
- Change to encryption or retention architecture
- Annual tabletop exercise
