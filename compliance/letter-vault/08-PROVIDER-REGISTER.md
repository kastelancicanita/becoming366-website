# Provider Register

**Service:** The Letter Vault  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** 2026-09-11 (dashboard + official provider legal documentation)

---

## Purpose

Register of infrastructure and processor services used by The Letter Vault, based on verified repository configuration, manual dashboard checks, and official provider legal documentation dated **2026-09-11**. Items marked **VERIFY BEFORE PUBLIC LAUNCH** remain open until evidence is recorded.

---

## 1. Cloudflare Workers

| Field | Detail |
|-------|--------|
| Role | Serverless API runtime — routing, encryption/decryption, scheduling, webhooks |
| Worker names | `letter-vault-api-dev`, `letter-vault-api-staging`, `letter-vault-api-production` |
| Config | `letter-vault/worker/wrangler.toml` |
| Data processed | All application logic; transient plaintext during seal/delivery |
| Secrets stored | Supabase keys, master key, Resend/MailerSend keys, admin tokens, webhook secrets |
| DPA | **Verified 2026-09-11 (official docs)** — [Cloudflare Customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/) v6.4 (effective April 3, 2026) forms part of the [Self-Serve Subscription Agreement](https://www.cloudflare.com/terms/); effective on service acceptance; **no separate signed DPA required** for self-serve use |
| Subprocessors | **Verified 2026-09-11 (official list)** — [Cloudflare services sub-processors](https://www.cloudflare.com/gdpr/subprocessors/cloudflare-services/) (last updated October 1, 2025). List is **activity-specific**; Letter Vault uses Workers + Pages only. Cloudflare Group affiliates may process for account/engineering support. Third-party entries are tagged to specific product activities (support tools, Developer Platform, Workers AI, AI Gateway, etc.) — **not all published sub-processors apply to Workers/Pages use** |
| Location / transfers | **Verified 2026-09-11 (official DPA)** — Services may involve processing/transfers from Originating Countries to Recipient Countries via Cloudflare’s global network (Customer DPA §7.1). **Restricted Transfers:** EU SCCs (Commission Decision 2021/914) and UK Addendum (Customer DPA §6.2). **US transfers** under Cloudflare Data Privacy Framework are not Restricted Transfers (§6.4). Customer Content may be routed through Cloudflare’s network per DPA Annex 1 |

---

## 2. Supabase (PostgreSQL)

| Field | Detail |
|-------|--------|
| Role | Primary database — letters, entitlements, sessions, audit, suppression |
| Production project | `letter-vault-production` (verified 2026-09-11) |
| Region | West EU (Ireland) — technical region `eu-west-1` (verified 2026-09-11) |
| Access | Service role key from Worker only (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) |
| RLS | Enabled on privacy/audit tables |
| Data processed | Encrypted ciphertext, emails, metadata, audit timestamps |
| Encryption | Letter content encrypted at application layer (AES-256-GCM) before storage |
| Backups | **VERIFY BEFORE PUBLIC LAUNCH** — backup retention and restore testing not verified in dashboard pass |
| DPA | **Verified 2026-09-11** — Organization Legal Documents state DPA is incorporated into Supabase Terms of Service; protections apply automatically; no separate signed DPA required. Transfer Impact Assessment (TIA) available to organizations — **not reviewed in this pass** |
| Subprocessors | **Verified 2026-09-11 (official list)** — [Subprocessor List (June 1, 2026 PDF)](https://supabase.com/legal/subprocessor-list/June-1-2026.pdf), indexed at [customer resources](https://supabase.com/legal/customer-resources/subprocessor-list). Hosting-relevant entries include **Amazon Web Services, Inc.**, **Cloudflare, Inc.**, **Fly.io, Inc.**, **Google, LLC** (each listed for hosting services), plus support/ops vendors on the authoritative PDF. 30-day change notice per Supabase DPA §6.3 |
| International transfers | **Verified 2026-09-11 (official DPA)** — EU SCCs (Commission Decision EU 2021/914) apply per [Supabase DPA](https://supabase.com/legal/dpa) §12.1 where required; acceptance of the Agreement has the same effect as signing SCCs (§12.2). Processing may occur where Supabase/sub-processors maintain facilities (§6.1); production project is directed to **eu-west-1**. TIA available to organizations — **TIA content not reviewed in this pass** |
| AI / data sharing | Supabase AI Assistant data sharing: **Disabled** (verified 2026-09-11) |

---

## 3. Resend

| Field | Detail |
|-------|--------|
| Role | Email delivery for **purchaser operational mail** and **verified / non-Surprise recipient delivery** (including Myself). Not used when `delivery_email_mode=surprise` (Surprise → MailerSend). |
| Usage | Seal confirmations; management magic links; access recovery; delivery-email verification; support contact relay; ops alerts; verified / non-Surprise and Myself future-letter delivery |
| Secrets | `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` |
| Webhook | `/v1/webhooks/resend` |
| Data processed | Email addresses; support message content; ops alert metadata (no letter body in ops alerts); **plaintext letter body at send for verified / non-Surprise and Myself delivery** |
| Routing code | `surprise-delivery-policy.ts` (`evaluateRecipientBodyDelivery`), `delivery-provider.ts`, `scheduler.ts` |
| Sending domain | `vault.becoming366.com` — **Verified** (2026-09-11); live sending operational |
| DPA | **Verified 2026-09-11 (official docs)** — [Resend DPA](https://resend.com/legal/dpa) incorporated into Resend Terms of Service Agreement; legally binding upon Customer entering the Agreement; **no separate signature required**. Executed copy accessible via Resend dashboard per provider docs |
| Subprocessors | **Verified 2026-09-11 (official list)** — [resend.com/legal/subprocessors](https://resend.com/legal/subprocessors) (includes Amazon Web Services hosting/sending, Cloudflare WAF, Google email/analytics, Svix webhooks, and others — activity-labelled). 14-day notice of sub-processor changes per Resend DPA §4.2 |
| International transfers | **Verified 2026-09-11 (official DPA)** — Primary processing operations in the **United States** (Resend DPA §6.1). ex-EEA/ex-UK transfers use **EU SCCs** (Modules 1–3 as applicable) and **UK SCCs** with UK Addendum (§6.2–6.4). Supplementary measures in §6.6. Resend references EU-U.S. DPF / UK Extension cooperation (§6.7) |

---

## 4. MailerSend

| Field | Detail |
|-------|--------|
| Role | Email delivery for **Surprise recipient delivery only** |
| Usage | Surprise-mode future-delivery letter emails to recipients (`delivery_email_mode=surprise`) |
| Secrets | `MAILERSEND_API_TOKEN`, `MAILERSEND_SURPRISE_FROM_EMAIL`, `MAILERSEND_SURPRISE_FROM_NAME`, `MAILERSEND_WEBHOOK_SECRET` |
| Webhook | `/v1/webhooks/mailersend` |
| From domain | `surprise.vault.becoming366.com` — **Verified** and ready to use (2026-09-11). Recommended sender: `letters@surprise.vault.becoming366.com` (per wrangler.toml comment — isolated subdomain) |
| Data processed | Recipient email, plaintext letter body at send, delivery events |
| Operational test | Staging/live test evidence 2026-09-11: 4 sent / 4 delivered / 0 rejected |
| Launch gate | `SURPRISE_DELIVERY_ENABLED` must be `"true"` to unlock Surprise — **currently OFF in production** (unchanged) |
| DPA | **VERIFY BEFORE PUBLIC LAUNCH** — DPA status not verified in dashboard pass |
| Subprocessors | **VERIFY BEFORE PUBLIC LAUNCH** |
| International transfers | **VERIFY BEFORE PUBLIC LAUNCH** |

---

## 5. Cloudflare Pages (UI hosting)

| Field | Detail |
|-------|--------|
| Role | Static hosting for Letter Vault frontend and main Becoming 366 site |
| DPA | Same as Cloudflare Workers — Self-Serve Subscription Agreement + [Customer DPA](https://www.cloudflare.com/cloudflare-customer-dpa/) (verified 2026-09-11) |
| Project | `becoming366-website` — production branch `main`, automatic deployments **Enabled** (verified 2026-09-11) |
| Git build (verified 2026-09-11) | Build command: `npm run pages:build`; build output directory: `dist`; root directory unchanged (`/`) |
| Repo exclusion | `scripts/pages-public-build.mjs` builds `dist/` excluding `compliance/`; `deploy-production-release.mjs` deploys `dist/` only |
| URLs | Staging preview URL in wrangler; production `https://becoming366.com` |
| Data processed | Static assets only; drafts in browser local storage |
| Compliance docs | **Verified 2026-09-11** — `compliance/` excluded from Pages output; live URL `https://becoming366.com/compliance/letter-vault/08-PROVIDER-REGISTER.md` returned **404** before Letter Vault production release. Production Letter Vault staging changes **not deployed** at time of check |

---

## 6. Etsy (marketplace)

| Field | Detail |
|-------|--------|
| Role | External purchase channel (marketplace; no automated Letter Vault integration at launch) |
| Integration status | **No Etsy API, webhook, or automatic entitlement creation in repo** |
| Current flow | Manual / admin-only entitlement issuance; access codes distributed outside automated Etsy integration |
| Data shared | **VERIFY BEFORE PUBLIC LAUNCH** — Etsy DPA and data sharing if/when API integration is added |

---

## Provider routing summary

| Email type | Provider |
|------------|----------|
| Seal confirmation | Resend |
| Management magic links | Resend |
| Access recovery | Resend |
| Delivery-email verification | Resend |
| Purchaser support / ops alerts | Resend |
| Verified / non-Surprise recipient delivery (includes Myself) | Resend |
| Surprise recipient delivery | MailerSend — blocked in production unless `SURPRISE_DELIVERY_ENABLED==="true"` (**currently OFF** in production per `wrangler.toml`) |

---

## Security controls (cross-provider)

- Webhook signature verification (Resend, MailerSend)
- Production admin token for ops routes
- No letter plaintext in ops alert emails
- Encryption at rest in Supabase — **not zero-knowledge**

---

## Review checklist before public launch

- [x] Supabase DPA status confirmed — incorporated in ToS (2026-09-11)
- [x] Cloudflare DPA verified — Self-Serve Agreement + Customer DPA (2026-09-11 official docs)
- [x] Resend DPA verified — incorporated in Terms; no separate signature (2026-09-11 official docs)
- [ ] MailerSend DPA — **not required for Verify-Now / Surprise-OFF launch**
- [x] Subprocessor lists reviewed for active launch processors — Cloudflare, Supabase, Resend (2026-09-11 official lists)
- [x] International transfer mechanisms recorded for active launch processors — EU SCCs / UK Addendum / DPF references per provider DPAs (2026-09-11 official docs)
- [x] Supabase project region confirmed — `eu-west-1` / West EU (Ireland) (2026-09-11)
- [x] Resend sending domain verified — `vault.becoming366.com` (2026-09-11)
- [x] MailerSend domain verified — `surprise.vault.becoming366.com` (2026-09-11)
- [x] Compliance folder excluded from public static deploy (2026-09-11)
- [ ] Production Surprise enable decision documented in `09-COMPLIANCE-REVIEW-LOG.md`

---

## Review triggers

- New provider or secret added to `env.ts` / `wrangler.toml`
- Change in email routing logic
- Provider incident or DPA expiry
- Annual vendor review
