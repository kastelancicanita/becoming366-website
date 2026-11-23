# Internal: Letter Vault withdrawal notice and manual refund

Short ops checklist. Not customer-facing. No automatic refunds. No automatic content wipe.

## When a notice arrives

1. Ops email subject: `Letter Vault — contract withdrawal notice received` (from the web form).
2. Customer already received a durable-medium confirmation of receipt (name, emails, order ref if any, date/time of submission).
3. Treat the notice as **given** when submitted. Do not tell the customer their right “starts only after we approve.”

## What the form does *not* do

- Does not wipe letter content
- Does not send cancelled letters
- Does not revoke Vault access
- Does not create a Stripe refund

## Triage (keep paths distinct)

| Path | Action |
|------|--------|
| Withdrawal within 14 days of purchase | Manual **100%** Stripe refund (no partial-use deduction), within the legal deadline |
| Notice after 14 days (change of mind) | No voluntary refund; confirm other statutory paths if relevant |
| Service problem / non-conformity | Support investigation; separate from change-of-mind |
| Cancel sealed letter (in Vault) | Delivery stop only; not a purchase withdrawal or refund |

## Manual refund (Stripe Dashboard)

1. Identify the Checkout Session / PaymentIntent (purchase email + order reference from the notice).
2. Confirm the notice date/time vs purchase date (14-day window).
3. If within 14 days: refund **100%** of the amount paid in Stripe Dashboard. Do not deduct for partial use.
4. Complete the refund within the period required by applicable law.
5. Record customer email + Stripe refund id.

## After a valid withdrawal (secure wrap-up — manual)

Do these separately from the form. Do **not** auto-delete content and do **not** send cancelled letters.

1. **Access** — stop further Vault entry for that purchase (disable or rotate access as you normally would for support).
2. **Scheduled letters** — stop future delivery so nothing still pending is sent after withdrawal.
3. **Personal data** — handle remaining purchaser / recipient data under the Letter Vault privacy notice (retain only what you still need for legal/accounting obligations).

## Out of scope for voluntary refund

After the 14-day change-of-mind window, do not offer a goodwill refund for change of mind. Defective-service and other mandatory remedies still apply when the facts support them.
