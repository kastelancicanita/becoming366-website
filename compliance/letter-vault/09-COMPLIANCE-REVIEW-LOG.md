# Compliance Review Log

**Service:** The Letter Vault  
**Document status:** Internal governance — not customer-facing

---

## Log entries

| Date | Reviewer | Scope | Outcome | Next action |
|------|----------|-------|---------|-------------|
| 2026-09-11 | Implementation pass | Initial compliance document set created | Draft internal docs populated from repo-verified facts | Complete VERIFY BEFORE PUBLIC LAUNCH items |
| 2026-09-11 | Implementation pass | Public Privacy & Safety page | Full legal copy published in `letter-vault/privacy-safety/index.html` | Replace `[LEGAL BUSINESS ADDRESS]` and `[BUSINESS IDENTIFIER IF REQUIRED]` |
| 2026-09-11 | Implementation pass | Sender display name (migration 019) | Non-Myself letters collect sender-selected display name; delivery SOURCE uses stored name; purchaser email not disclosed to recipients | Apply migration 019 before deploy |
| _pending_ | Legal counsel | Article 14(5)(b) assessment | — | External review before Surprise production enable |
| _pending_ | Legal counsel | LIA sign-off | — | Formal approval |
| 2026-09-11 | Ops (Anita) | Provider dashboard verification | Supabase region/DPA (ToS-incorporated), Resend/MailerSend domains verified, MailerSend test delivery 4/4, Pages `dist` build + compliance 404 confirmed; Surprise gate remains OFF | Complete active-processor legal documentation verification |
| 2026-09-11 | Ops (Anita) | Active provider legal docs (official sources) | Cloudflare, Resend, Supabase DPA/subprocessor/transfer facts verified from official provider documentation; recorded in `08-PROVIDER-REGISTER.md` and ROPA transfer rows | Supabase backups; MailerSend legal docs only if Surprise enabled |
| _pending_ | Ops | Production Surprise gate | — | `SURPRISE_DELIVERY_ENABLED` currently OFF; MailerSend domain ready but feature not enabled |

---

## Open VERIFY BEFORE PUBLIC LAUNCH items (summary)

| Item | Document |
|------|----------|
| Supabase backup retention and restore procedures | `05-RETENTION-SCHEDULE.md`, `08-PROVIDER-REGISTER.md` |
| MailerSend DPA, subprocessors, transfers | `08-PROVIDER-REGISTER.md` — only if Surprise enabled |
| Named incident response contacts | `07-INCIDENT-RESPONSE.md` |
| Support mail retention policy | `04-ROPA.md`, `06-DATA-SUBJECT-REQUEST-PROCEDURE.md` |
| Post-entitlement policy acceptance retention | `05-RETENTION-SCHEDULE.md` |
| Etsy DPA/data sharing (if/when API integration added — manual entitlements only at launch) | `08-PROVIDER-REGISTER.md` |
| Article 14(5)(b) legal certainty | `02-ARTICLE-14-5B-ASSESSMENT.md` — explicitly not asserted |
| Production Surprise enable decision | `09-COMPLIANCE-REVIEW-LOG.md`, `08-PROVIDER-REGISTER.md` |

### Closed in provider verification (2026-09-11)

| Item | Evidence |
|------|----------|
| Controller identity / business address | A DIGITAL, obrt — Sv. Martina 105, Podstrana – Sveti Martin, Croatia; hello@becoming366.com; no OIB published |
| Supabase production project and region | `letter-vault-production`, `eu-west-1` / West EU (Ireland) |
| Supabase DPA (ToS-incorporated) | Organization Legal Documents — no separate signed DPA required |
| Supabase subprocessor list | Official June 1, 2026 PDF |
| Supabase international transfers | EU SCCs per Supabase DPA §12 |
| Supabase AI Assistant data sharing | Disabled |
| Cloudflare DPA (Workers + Pages) | Self-Serve Subscription Agreement + Customer DPA v6.4 — no separate signed DPA for self-serve |
| Cloudflare subprocessors | Official cloudflare-services sub-processor list (Oct 1, 2025) |
| Cloudflare transfers | EU SCCs / UK Addendum; US Data Privacy Framework per Customer DPA §6 |
| Resend domain | `vault.becoming366.com` verified; live sending operational |
| Resend DPA | Incorporated in Terms; binding on Agreement acceptance |
| Resend subprocessors | Official resend.com/legal/subprocessors list |
| Resend international transfers | EU SCCs / UK SCCs; primary US processing per Resend DPA §6 |
| MailerSend domain | `surprise.vault.becoming366.com` verified; 4 sent / 4 delivered / 0 rejected — **Surprise OFF at launch** |
| Compliance folder Pages exclusion | Repo `dist` build + Git `npm run pages:build` / `dist`; live compliance URL 404 |

---

## Policy version registry

| Policy | Version | Audit location |
|--------|---------|----------------|
| Purchaser first-use confirmation | `2026-09-v1` | `letter_vault_purchaser_policy_acceptances` |
| Surprise personal declaration | `2026-09-v1` | `letter_vault_surprise_declarations` |
| Minor guardian declaration | `2026-09-v1` | `letter_vault_minor_guardian_declarations` (`scope_key`) |

Bump version constants in `privacy-policy-constants.ts` / `surprise-declaration.ts` when customer-facing copy changes; re-run compliance review.

---

## Scheduled reviews

| Review | Frequency | Owner |
|--------|-----------|-------|
| Full compliance pack | Annual (once live) | _[assign]_ |
| LIA / Article 14(5)(b) | On trigger events in `01-LIA.md`, `02-ARTICLE-14-5B-ASSESSMENT.md` | _[assign]_ |
| Provider register | Annual or on vendor change | _[assign]_ |
| Retention schedule vs implementation | After any migration touching retention | _[assign]_ |

---

## Change log template

```
Date:
Changed by:
Documents affected:
Summary of change:
Risk impact:
Approval:
Follow-up tasks:
```
