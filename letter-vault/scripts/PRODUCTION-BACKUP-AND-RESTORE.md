# Production Supabase — backup & restore (Letter Vault)

**Project:** `letter-vault-production` (ref fingerprint `ktilyutt…`, region `eu-west-1`)  
**Do not** use the staging project (`syuouuz…`).

## Before any production migration or Worker deploy

1. Open [Supabase Dashboard](https://supabase.com/dashboard) → project **letter-vault-production**.
2. Confirm the URL ref matches production health fingerprint (`ktilyutt…` from `GET /v1/health`).
3. Take a **backup you can restore from**:
   - **Preferred (Pro):** **Project Settings → Database → Backups** — note the latest automatic backup timestamp, or trigger a manual backup if the plan allows.
   - **Logical dump (any plan):** **Project Settings → Database** — use the connection string (pooler or direct) only in a private terminal; run a client-side dump to an encrypted local disk (e.g. `pg_dump` custom format). Store outside the git repo (never under `letter-vault/` that Pages might touch). Do not commit dump files.
4. Record: date/time (UTC), who took it, backup type (dashboard vs `pg_dump`), and that it was **before** applying 024–027.

## What backup protects

- Schema and data as of the backup moment (entitlements, letters ciphertext, Stripe purchase rows, etc.).

## What rollback cannot promise

- Restoring a backup **replays the database to that earlier point**.
- Any **new production rows** after the backup (new purchases, seals, cancellations, delivery attempts, webhook events) **will be lost** if you restore.
- Application rollback alone (Worker / Pages) does **not** undo a completed SQL migration; schema rollback needs a tested reverse script (e.g. `migrations/rollback/027_letter_design_key_rollback.sql`) **after** Worker rollback, or a full backup restore.
- Point-in-time recovery (if enabled on the plan) can reduce loss but still may drop writes after the chosen restore time — treat it as **data loss relative to “now”**, not a zero-loss undo.

## If something goes wrong after migration / deploy

1. **Stop** further writes if possible (pause new deploys; do not re-run migrations).
2. Prefer **application rollback first** (previous Worker version + previous Pages deployment) if the schema is still compatible.
3. If the database is inconsistent or migration must be undone:
   - Restore from the pre-change backup (or PITR to just before migration), **accepting loss of newer data**, **or**
   - Apply a verified SQL rollback script only when it matches the applied forward migration and the rolled-back Worker.
4. Re-check `/v1/health` and a read-only schema probe before serving traffic again.

## Out of scope for this note

- Staging backups (separate project).
- Cloudflare Pages / Worker rollback (version rollback in Cloudflare dashboard / wrangler — separate from Supabase).
