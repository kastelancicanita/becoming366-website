# Data Subject Request Procedure

**Service:** The Letter Vault  
**Contact:** hello@becoming366.com  
**Document status:** Internal governance — not customer-facing  
**Last reviewed:** September 2026

---

## 1. Scope

This procedure covers GDPR (and equivalent) rights requests for:

- **Purchasers** — people who bought or use The Letter Vault
- **Recipients** — people who receive or may receive a letter, including Surprise recipients
- **Guardians** — requests concerning a minor recipient's information

---

## 2. Intake channel

| Channel | Address |
|---------|---------|
| Email | hello@becoming366.com |
| In-app | Vault support contact form (`POST /v1/vault/support/contact`) |

Requester should state the request concerns **The Letter Vault** and describe the desired action.

**Do not** request passwords, access codes, encryption keys, or unnecessary ID documents via ordinary email.

---

## 3. Request types

| Right | Purchaser | Recipient | Notes |
|-------|-----------|-----------|-------|
| Access | Yes | Yes | Letter content may be purged post-delivery |
| Rectification | Yes | Limited | Delivery email updates where product supports |
| Erasure | Yes | Yes | May trigger expedited purge |
| Restriction | Yes | Yes | May pause pending delivery |
| Objection | Limited | **Yes — priority for Surprise** | See section 5 |
| Portability | Limited | Limited | Where Art. 20 conditions met |
| Complaint referral | Inform AZOP rights | Inform AZOP rights | Public copy references AZOP |

---

## 4. Identity verification

Because data involves private correspondence:

1. Match requester to known email (purchaser entitlement email or recipient delivery email).
2. For recipients without account: verify control of the email address in question (reasonable steps only).
3. For guardian requests about a minor: verify guardian relationship proportionately — **no** birth certificate/ID requirement in current product.
4. For objection ops: require manual support verification before admin route — `confirm_verified: true` on production endpoint.

Document verification steps in support ticket; do not store excessive identity material.

---

## 5. Recipient objection workflow (Surprise)

**Public promise:** sender's surprise wish does not remove recipient rights.

### Step 1 — Intake

Recipient emails hello@becoming366.com with:

- recipient email address
- optional public letter ID if known
- statement of objection / stop delivery request

### Step 2 — Support verification

Support manually verifies identity. Record `support_reference` if used.

### Step 3 — Admin execution

Production admin calls:

```
POST /v1/production/ops/privacy/recipient-objection
{
  "recipient_email": "...",
  "public_letter_id": "..." ,  // optional
  "confirm_verified": true,
  "support_reference": "..."
}
```

Staging equivalent: `POST /v1/staging/ops/privacy/recipient-objection`

### Step 4 — System actions (`processVerifiedRecipientObjection`)

- Find pending letters for recipient email
- Cancel stoppable statuses (SEALED, AWAITING_DELIVERY_EMAIL, RETRY_REQUIRED, PROCESSING)
- Force purge content (`purgeLetterContent` with `force: true`)
- Skip already delivered (cannot recall)
- Apply suppression (`recipient_objection` reason)

### Step 5 — Response to requester

Confirm actions taken. Do not disclose purchaser identity beyond what delivery policy allows.

---

## 6. Expedited erasure

For verified erasure of specific letter(s):

```
POST /v1/production/ops/privacy/expedited-purge
```

Requires production admin auth. Use when 30-day window is too long for valid request.

---

## 7. After delivery limitations

- Email already in recipient's mailbox **cannot be recalled** from their provider.
- Remaining Letter Vault copies subject to 30-day purge unless earlier erasure requested and executed.
- Valid request may still affect retained metadata and suppression records.

---

## 8. Response timelines

| Jurisdiction | Target |
|--------------|--------|
| GDPR | 1 month (extendable by 2 months if complex) |

Log receipt date, verification date, completion date.

---

## 9. Audit trail

Record:

- request type and date
- verification method (summary)
- actions taken (cancel, purge, suppress)
- ops API response (no plaintext letter content in logs)
- policy version if acceptance-related

Tables may include: retention runs, suppression records, letter status history. **VERIFY BEFORE PUBLIC LAUNCH** — formal DSR log table/process if required internally.

---

## 10. Escalation

| Situation | Action |
|-----------|--------|
| Child recipient request | Age-appropriate language; guardian involvement where appropriate |
| Legal order | **VERIFY BEFORE PUBLIC LAUNCH** — legal counsel process |
| AZOP inquiry | Coordinate with `07-INCIDENT-RESPONSE.md` |
| Purchaser vs recipient conflict | Apply law; prioritise valid recipient objection for pending Surprise |

---

## 11. Review triggers

- Change to objection API or purge logic
- New request channels
- Regulatory guidance on Surprise/recipient rights
- Significant increase in request volume
