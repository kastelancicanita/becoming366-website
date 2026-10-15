# Retention Schedule

**Service:** The Letter Vault  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026  
**Implementation source:** `worker/src/lib/retention-anchors.ts`, `worker/src/db/retention.ts`

---

## Core rule

**Letter content and unnecessary recipient PII:** normally deleted within **30 days** after the applicable lifecycle anchor (`CONTENT_RETENTION_DAYS = 30`).

This matches public-facing Storage & Deletion and Terms copy.

---

## Letter content retention

| State | Anchor event | Purge due | Implementation |
|-------|--------------|-----------|----------------|
| Pending (SEALED, AWAITING_DELIVERY_EMAIL, RETRY_REQUIRED, PROCESSING) | — | Not set | Retained while service active |
| Delivered (DELIVERED) | `delivered_at` | +30 days | `retentionAnchorPatchForStatus("DELIVERED")` |
| Sent (SENT) | `sent_at` | +30 days | `retentionAnchorPatchForStatus("SENT")` |
| Cancelled (CANCELLED) | `cancelled_at` | +30 days | `retentionAnchorPatchForStatus("CANCELLED")` |
| Terminal failure (FAILED, BOUNCED, BLOCKED) | `undeliverable_closed_at` | +30 days | `retentionAnchorPatchForStatus` for terminal statuses |

### Purge action (`purgeLetterContent`)

When due (or forced via expedited purge / recipient objection):

- Clears ciphertext fields, DEK wrap, purchaser/recipient email, recipient context
- Sets `content_hash` to `purged`
- Redacts outbound email rows to `redacted@purged.local`
- Deletes delivery email change tokens for letter
- May rollup collection PII when no active letters remain
- May redact suppression email to hash when no active letters need the address

### Eligible purge statuses

Normal cleanup: `DELIVERED`, `CANCELLED`, `FAILED`, `BOUNCED`, `BLOCKED`, `SENT`

Expedited force purge also accepts `CANCELLED` via `EXPEDITED_PURGE_STATUSES`.

---

## Non-letter data retention

| Data type | Retention | Source |
|-----------|-----------|--------|
| Auth attempts | 90 days | `deleteExpiredAuthAttempts` |
| Vault sessions | 30 days after expiry | `deleteExpiredVaultSessions` |
| Management sessions | 30 days after expiry | `deleteExpiredManagementSessions` |
| Management tokens | 30 days after expiry | `deleteExpiredManagementTokens` |
| Delivery email change tokens | 30 days after expiry | `deleteExpiredDeliveryEmailChanges` |

---

## Recipient suppression records

| Scenario | Retention |
|----------|-----------|
| Active objection / bounce / complaint | Retained while needed to block delivery |
| No active letters for email | Email redacted to hash; record may persist for prevention |
| Reason `recipient_objection` | Minimal protected record per public policy |

---

## Policy acceptance audit

| Table | Content | Retention |
|-------|---------|-----------|
| `letter_vault_purchaser_policy_acceptances` | Version `2026-09-v1`, timestamp | Entitlement lifetime — **VERIFY BEFORE PUBLIC LAUNCH** post-entitlement retention |
| `letter_vault_minor_guardian_declarations` | Version `2026-09-v1`, `scope_key` | Linked to entitlement/collection |
| `letter_vault_surprise_declarations` | Version `2026-09-v1` | Linked to collection/letter |

Metadata only — no duplicated legal text stored.

---

## Privacy erasure (expedited)

Routes:

- `POST /v1/production/ops/privacy/expedited-purge` — force purge eligible letter
- Recipient objection flow — cancel pending + force purge + suppression

Verified privacy requests may require deletion **before** the 30-day window.

---

## Backups

Public policy states operational backups may temporarily retain deleted data until backup lifecycle overwrites them. Supabase production region `eu-west-1` (Ireland) verified 2026-09-11 — see `08-PROVIDER-REGISTER.md`. **VERIFY BEFORE PUBLIC LAUNCH** — Supabase backup retention and restore procedures not verified in dashboard pass.

---

## Cleanup job

| Setting | Value |
|---------|-------|
| Flag | `RETENTION_CLEANUP_ENABLED=true` (staging + production in wrangler.toml) |
| Cron | Daily 04:00 UTC + minute scheduler (staging/production triggers) |
| Batch limit | 50 letters per run |
| Audit | `letter_vault_retention_runs` table |

---

## Review triggers

- Change to `CONTENT_RETENTION_DAYS`
- New letter statuses added
- Regulatory requirement for shorter/longer retention
- Collection PII rollup logic change
