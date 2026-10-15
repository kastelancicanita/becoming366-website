# Article 14(5)(b) Assessment — Surprise Delivery Delayed Notice

**Service:** The Letter Vault — Keep It a Surprise  
**Controller:** A DIGITAL, trading as Becoming 366  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026  
**Surprise declaration version:** `2026-09-v1`

---

## Important legal caveat

**This document does NOT state that Article 14(5)(b) GDPR applicability is settled law.** The approach described below is a documented operational and policy position based on the specific product design. It must be kept under legal review and may require adjustment following supervisory guidance, case law, or DPIA outcomes.

---

## 1. Exact objective

Preserve the **existence** of a specific private future communication until the **sender-selected delivery date**, without revealing to the recipient beforehand that such a communication has been arranged.

The impairment is to the **surprise element of a known-sender private letter**, not to anonymous or bulk communication.

---

## 2. Why individual advance notice would seriously impair that objective

If A DIGITAL contacted the recipient before the delivery date to provide full Article 14 information tied to a specific pending letter, that contact would necessarily reveal:

- that a private future letter exists;
- that someone the recipient knows has used The Letter Vault for them;
- the approximate timing intent (future delivery).

For purchasers who selected Keep It a Surprise, **any individual pre-delivery notice tied to the specific communication defeats the stated purpose** of the product option.

Public availability of Recipient Privacy information (`/privacy-safety/#recipient-privacy`) provides general transparency without revealing a specific pending letter to a specific person.

---

## 3. Why we are NOT relying on other Article 14(5) grounds

| Ground | Why not relied upon |
|--------|---------------------|
| Article 14(5)(a) — impossibility | Individual notice is not impossible; it is purpose-defeating for Surprise |
| Article 14(5)(c) — disproportionate effort | Not characterised as disproportionate effort; the issue is **serious impairment of the specific purpose** under 14(5)(b) |

---

## 4. Safeguards — public transparency

While individual notice is delayed for Surprise:

- Recipient Privacy section is publicly accessible at `/privacy-safety/#recipient-privacy`.
- Public copy explains why information may exist, legal bases, retention, objection rights, and contact details.
- Privacy & Data section explains the Article 14(5)(b) approach narrowly and states it is kept under review.

---

## 5. Safeguards — delivery-time individual transparency

For **non-myself** delivery, the future-delivery email includes a privacy layer **before** the letter body:

- Heading: `WHY ARE YOU RECEIVING THIS?`
- Body explains personal future delivery and Surprise rationale.
- Heading: `SOURCE OF YOUR INFORMATION`
- Body names the **sender-selected display name** stored at creation (not purchaser email; not asserted as legal identity verification).
- Link to Recipient Privacy Notice (`/privacy-safety/#recipient-privacy`).

**Myself delivery** omits this block (recipient is the purchaser).

No marketing copy, tracking pixels, or promotional CTAs are added to delivery emails (verified in `phase10-privacy-safety.test.ts`).

---

## 6. Safeguards — objection rights

Recipients may contact `hello@becoming366.com` before delivery.

After manual identity verification via support, ops may invoke:

- `POST /v1/production/ops/privacy/recipient-objection`
- `POST /v1/production/ops/privacy/expedited-purge`

Effects (from `processVerifiedRecipientObjection`):

- pending letters cancelled and content purged (`purgeLetterContent` with `force: true`);
- already-delivered mail cannot be recalled;
- minimal suppression record applied (`recipient_objection` reason) to prevent re-addition for Surprise delivery.

**The sender's wish to preserve a surprise does not remove recipient privacy rights.**

---

## 7. Narrow application

Article 14(5)(b) is applied only where:

- purchaser selected Keep It a Surprise;
- delivery is one-to-one personal correspondence;
- purchaser confirmed declaration `2026-09-v1`;
- production Surprise gate is enabled (`SURPRISE_DELIVERY_ENABLED=true` — currently **OFF** in production per `wrangler.toml`).

Not applied to:

- marketing or bulk use (prohibited by policy and declaration);
- myself delivery (purchaser is data subject);
- situations where law, safety, or a valid privacy request requires overriding action.

MailerSend is used for Surprise recipient delivery only; Resend handles purchaser operational mail and verified / non-Surprise (including Myself) recipient delivery — provider details in `08-PROVIDER-REGISTER.md`.

---

## 8. Legal uncertainty and review requirement

| Uncertainty | Action |
|-------------|--------|
| Whether Article 14(5)(b) applies to this product pattern under current CJEU/EDPB interpretation | External legal review recommended before public Surprise launch |
| Whether public notice alone satisfies fairness/transparency expectations | Monitor complaints and AZOP guidance |
| Cross-border recipient locations | Active launch processor transfer mechanisms documented in `08-PROVIDER-REGISTER.md` (2026-09-11). Article 14(5)(b) legal certainty remains separate — external review before Surprise launch |
| Interaction with ePrivacy rules for email contact | **VERIFY BEFORE PUBLIC LAUNCH** |

**This assessment must be revisited** when Surprise is enabled in production, when delivery volumes increase, or when regulatory guidance changes. Do not represent this as definitive legal conclusion in customer-facing copy beyond the qualified language already published.

---

## 9. Review triggers

- Enabling `SURPRISE_DELIVERY_ENABLED` in production
- Change to delivery email privacy layer copy or timing
- Material change to Recipient Privacy public notice
- Supervisory authority inquiry or sustained objection volume
- New case law on Article 14(5)(b) and surprise/timing-sensitive communications
- Expansion beyond personal one-to-one Surprise letters

---

## 10. Decision log

| Date | Decision | Notes |
|------|----------|-------|
| 2026-09 | Documented narrow 14(5)(b) position for Surprise | Legal certainty **not** asserted |
| _pending_ | External legal sign-off | Required before public Surprise launch |
