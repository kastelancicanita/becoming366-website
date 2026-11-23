import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANNIVERSARY_PARTNER_UNDER_18_CODE,
  isAnniversaryPartnerAgeBlocked,
  isCurrentlyUnder18FromDob,
  MINOR_GUARDIAN_REQUIRED_CODE,
  PURCHASER_POLICY_REQUIRED_CODE,
  requireGuardianForCollectionInit,
  requireGuardianForSlotOperation,
} from "../src/lib/privacy-enforcement";
import {
  handleVaultCollectionInit,
  handleVaultSinglePrepare,
  handleVaultSlotSeal,
  VAULT_SESSION_HEADER,
} from "../src/routes/vault";
import type { Env } from "../src/env";

const ENTITLEMENT_ID = "00000000-0000-4000-8000-000000000201";
const SLOT_ID = "00000000-0000-4000-8000-000000000301";
const TEST_MASTER = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

function stagingEnv(overrides: Partial<Env> = {}): Env {
  return {
    VAULT_ENV: "staging",
    LETTER_VAULT_MASTER_KEY_V1: TEST_MASTER,
    ...overrides,
  };
}

function sessionHeaders() {
  return {
    "Content-Type": "application/json",
    [VAULT_SESSION_HEADER]: "valid-session-token",
  };
}

vi.mock("../src/db/privacy-acceptance", () => ({
  hasPurchaserPolicyAcceptance: vi.fn(),
  hasMinorGuardianDeclaration: vi.fn(),
  listMinorGuardianScopesAccepted: vi.fn(async () => []),
}));

vi.mock("../src/db/vault", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/db/vault")>();
  return {
    ...actual,
    validateVaultSession: vi.fn(),
    fetchEntitlementProduct: vi.fn(),
    fetchCollectionByEntitlement: vi.fn(),
    countSlotsForEntitlement: vi.fn(),
    fetchSlotsForEntitlement: vi.fn(),
    insertSlots: vi.fn(),
    insertCollection: vi.fn(),
    initCollectionAtomic: vi.fn(),
    fetchSlotById: vi.fn(),
    fetchCollectionForEntitlement: vi.fn(),
    sealSlotAtomic: vi.fn(),
  };
});

vi.mock("../src/db/email-store", () => ({
  insertOutboundQueued: vi.fn(async () => ({
    row: { id: "out-1" },
    duplicate: false,
  })),
  markOutboundSending: vi.fn(async () => {}),
  markOutboundSendResult: vi.fn(async () => {}),
}));

vi.mock("../src/email/resend-client", () => ({
  sendViaResend: vi.fn(async () => ({ ok: true, providerMessageId: "msg-1" })),
}));

import {
  hasMinorGuardianDeclaration,
  hasPurchaserPolicyAcceptance,
} from "../src/db/privacy-acceptance";
import {
  countSlotsForEntitlement,
  fetchCollectionByEntitlement,
  fetchCollectionForEntitlement,
  fetchEntitlementProduct,
  fetchSlotById,
  fetchSlotsForEntitlement,
  insertCollection,
  initCollectionAtomic,
  insertSlots,
  sealSlotAtomic,
  validateVaultSession,
} from "../src/db/vault";

describe("privacy enforcement helpers", () => {
  it("computes under-18 from DOB consistently with FIXED_MILESTONES gate", () => {
    const asOf = new Date("2026-09-11T12:00:00.000Z");
    expect(isCurrentlyUnder18FromDob("2008-09-12", asOf)).toBe(true);
    expect(isCurrentlyUnder18FromDob("2008-09-11", asOf)).toBe(false);
  });

  it("blocks anniversary partner without explicit 18+ confirmation", () => {
    expect(
      isAnniversaryPartnerAgeBlocked(
        { recurring_type: "anniversary" },
        { relationship: "My partner", recipient_name: "Sam", recipient_is_minor: true },
      ),
    ).toBe(true);
    expect(
      isAnniversaryPartnerAgeBlocked(
        { recurring_type: "anniversary" },
        { relationship: "My partner", recipient_name: "Sam" },
      ),
    ).toBe(true);
    expect(
      isAnniversaryPartnerAgeBlocked(
        { recurring_type: "anniversary" },
        {
          relationship: "My partner",
          recipient_name: "Sam",
          recipient_is_minor: false,
        },
      ),
    ).toBe(false);
  });

  it("does not infer minor from relationship labels alone", async () => {
    vi.mocked(hasMinorGuardianDeclaration).mockResolvedValue(false);
    const block = await requireGuardianForCollectionInit(stagingEnv(), ENTITLEMENT_ID, {
      mechanism: "RECURRING",
      templateConfig: { recurring_type: "birthday" },
      sharedRecipientContext: {
        relationship: "My daughter",
        recipient_name: "Emma",
      },
    });
    expect(block).toBeNull();
  });
});

describe("server-side purchaser policy bypass prevention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(validateVaultSession).mockResolvedValue({
      entitlement_id: ENTITLEMENT_ID,
    });
  });

  it("blocks single prepare without purchaser policy acceptance", async () => {
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(false);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "SINGLE",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
    } as never);

    const res = await handleVaultSinglePrepare(
      new Request("https://example.com/v1/vault/single/prepare", {
        method: "POST",
        headers: sessionHeaders(),
        body: "{}",
      }),
      stagingEnv(),
    );
    const json = (await res.json()) as { code?: string };
    expect(res.status).toBe(403);
    expect(json.code).toBe(PURCHASER_POLICY_REQUIRED_CODE);
    expect(insertSlots).not.toHaveBeenCalled();
  });

  it("blocks collection init without purchaser policy acceptance", async () => {
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(false);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      status: "active",
      letters_allowed: 5,
      letters_used: 0,
      display_title: "5 Letters",
      template_config: null,
    } as never);
    vi.mocked(fetchCollectionByEntitlement).mockResolvedValue(null);
    vi.mocked(countSlotsForEntitlement).mockResolvedValue(0);

    const res = await handleVaultCollectionInit(
      new Request("https://example.com/v1/vault/collection/init", {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({}),
      }),
      stagingEnv(),
    );
    const json = (await res.json()) as { code?: string };
    expect(res.status).toBe(403);
    expect(json.code).toBe(PURCHASER_POLICY_REQUIRED_CODE);
    expect(insertCollection).not.toHaveBeenCalled();
    expect(initCollectionAtomic).not.toHaveBeenCalled();
  });

  it("blocks seal without purchaser policy acceptance", async () => {
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(false);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "SINGLE",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
      collection_mechanism: "SINGLE",
    } as never);
    vi.mocked(fetchSlotById).mockResolvedValue({
      id: SLOT_ID,
      slot_status: "UNWRITTEN",
      slot_index: 1,
      delivery_at: new Date(Date.now() + 86400000).toISOString(),
      recipient_context: { relationship: "Myself" },
    } as never);

    const res = await handleVaultSlotSeal(
      new Request(`https://example.com/v1/vault/slots/${SLOT_ID}/seal`, {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({ letter_text: "Hello future me." }),
      }),
      stagingEnv(),
      SLOT_ID,
    );
    const json = (await res.json()) as { code?: string };
    expect(res.status).toBe(403);
    expect(json.code).toBe(PURCHASER_POLICY_REQUIRED_CODE);
    expect(sealSlotAtomic).not.toHaveBeenCalled();
  });

  it("requires purchaser policy for MYSELF seal (minor logic skipped only)", async () => {
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(false);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "SINGLE",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
      collection_mechanism: "SINGLE",
    } as never);
    vi.mocked(fetchSlotById).mockResolvedValue({
      id: SLOT_ID,
      slot_status: "UNWRITTEN",
      slot_index: 1,
      delivery_at: new Date(Date.now() + 86400000).toISOString(),
      recipient_context: { relationship: "Myself" },
    } as never);

    const res = await handleVaultSlotSeal(
      new Request(`https://example.com/v1/vault/slots/${SLOT_ID}/seal`, {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({
          letter_text: "Dear future me",
          recipient_context: { relationship: "Myself" },
        }),
      }),
      stagingEnv(),
      SLOT_ID,
    );
    expect(res.status).toBe(403);
    expect(hasMinorGuardianDeclaration).not.toHaveBeenCalled();
  });

  it("allows single prepare when purchaser policy is accepted", async () => {
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(true);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "SINGLE",
      status: "active",
      letters_allowed: 1,
      letters_used: 0,
    } as never);
    vi.mocked(fetchSlotsForEntitlement).mockResolvedValue([
      {
        id: SLOT_ID,
        slot_index: 1,
        slot_status: "UNWRITTEN",
        moment_label: "Your letter",
        delivery_at: new Date(Date.now() + 86400000).toISOString(),
      },
    ] as never);

    const res = await handleVaultSinglePrepare(
      new Request("https://example.com/v1/vault/single/prepare", {
        method: "POST",
        headers: sessionHeaders(),
        body: "{}",
      }),
      stagingEnv(),
    );
    expect(res.status).toBe(200);
  });
});

describe("server-side guardian bypass prevention", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(validateVaultSession).mockResolvedValue({
      entitlement_id: ENTITLEMENT_ID,
    });
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(true);
  });

  it("blocks FREE_COLLECTION seal for explicit minor without guardian scope", async () => {
    vi.mocked(hasMinorGuardianDeclaration).mockResolvedValue(false);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      status: "active",
      letters_allowed: 5,
      letters_used: 0,
    } as never);
    vi.mocked(fetchSlotById).mockResolvedValue({
      id: SLOT_ID,
      slot_status: "UNWRITTEN",
      slot_index: 1,
      delivery_at: new Date(Date.now() + 86400000).toISOString(),
      recipient_context: {
        relationship: "My daughter",
        recipient_name: "Emma",
        recipient_is_minor: true,
      },
      sender_display_name: "Mom",
    } as never);

    const res = await handleVaultSlotSeal(
      new Request(`https://example.com/v1/vault/slots/${SLOT_ID}/seal`, {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({
          letter_text: "Happy birthday",
          sender_display_name: "Mom",
        }),
      }),
      stagingEnv(),
      SLOT_ID,
    );
    const json = (await res.json()) as { code?: string };
    expect(res.status).toBe(403);
    expect(json.code).toBe(MINOR_GUARDIAN_REQUIRED_CODE);
    expect(sealSlotAtomic).not.toHaveBeenCalled();
  });

  it("allows FREE_COLLECTION seal when guardian scope is accepted", async () => {
    vi.mocked(hasMinorGuardianDeclaration).mockImplementation(
      async (_env, _ent, scope) => scope === `slot:${SLOT_ID}`,
    );
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      status: "active",
      letters_allowed: 5,
      letters_used: 0,
    } as never);
    vi.mocked(fetchSlotById).mockResolvedValue({
      id: SLOT_ID,
      slot_status: "UNWRITTEN",
      slot_index: 1,
      delivery_at: new Date(Date.now() + 86400000).toISOString(),
      recipient_context: {
        relationship: "My daughter",
        recipient_name: "Emma",
        recipient_is_minor: true,
      },
      sender_display_name: "Mom",
    } as never);
    vi.mocked(sealSlotAtomic).mockResolvedValue({
      letter_id: "letter-1",
      public_letter_id: "LV-ABCD1234",
      letters_used: 1,
      letters_allowed: 5,
    } as never);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      status: "active",
      letters_allowed: 5,
      letters_used: 0,
      purchaser_email: "buyer@example.com",
    } as never);

    const res = await handleVaultSlotSeal(
      new Request(`https://example.com/v1/vault/slots/${SLOT_ID}/seal`, {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({
          letter_text: "Happy birthday",
        }),
      }),
      stagingEnv(),
      SLOT_ID,
    );
    expect(res.status).toBe(200);
    expect(sealSlotAtomic).toHaveBeenCalled();
  });

  it("blocks anniversary partner under 18 on collection init (no guardian workaround)", async () => {
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "COLLECTION",
      collection_mechanism: "RECURRING",
      status: "active",
      letters_allowed: 5,
      letters_used: 0,
      display_title: "Anniversary",
      template_config: { recurring_type: "anniversary" },
    } as never);
    vi.mocked(fetchCollectionByEntitlement).mockResolvedValue(null);
    vi.mocked(countSlotsForEntitlement).mockResolvedValue(0);

    const res = await handleVaultCollectionInit(
      new Request("https://example.com/v1/vault/collection/init", {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({
          base_date: "2007-03-15",
          shared_recipient_context: {
            relationship: "My partner",
            recipient_name: "Sam",
            recipient_is_minor: true,
          },
          sender_display_name: "Alex",
          selected_anniversary_numbers: [20, 21, 25, 30, 40],
        }),
      }),
      stagingEnv(),
    );
    const json = (await res.json()) as { code?: string };
    expect(res.status).toBe(403);
    expect(json.code).toBe(ANNIVERSARY_PARTNER_UNDER_18_CODE);
    expect(insertCollection).not.toHaveBeenCalled();
    expect(initCollectionAtomic).not.toHaveBeenCalled();
    expect(hasMinorGuardianDeclaration).not.toHaveBeenCalled();
  });

  it("blocks FIXED_MILESTONES init for under-18 DOB without collection guardian", async () => {
    vi.mocked(hasMinorGuardianDeclaration).mockResolvedValue(false);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      product_type: "COLLECTION",
      collection_mechanism: "FIXED_MILESTONES",
      status: "active",
      letters_allowed: 5,
      letters_used: 0,
      display_title: "Birthdays",
      template_config: { milestones: [16, 18, 21, 25, 30] },
    } as never);
    vi.mocked(fetchCollectionByEntitlement).mockResolvedValue(null);
    vi.mocked(countSlotsForEntitlement).mockResolvedValue(0);

    const res = await handleVaultCollectionInit(
      new Request("https://example.com/v1/vault/collection/init", {
        method: "POST",
        headers: sessionHeaders(),
        body: JSON.stringify({
          base_date: "2010-06-15",
          shared_recipient_context: {
            relationship: "My son",
            recipient_name: "Leo",
          },
          sender_display_name: "Parent",
          selected_milestone_ages: [18, 19, 20, 21, 22],
        }),
      }),
      stagingEnv(),
    );
    const json = (await res.json()) as { code?: string };
    expect(res.status).toBe(403);
    expect(json.code).toBe(MINOR_GUARDIAN_REQUIRED_CODE);
    expect(insertCollection).not.toHaveBeenCalled();
    expect(initCollectionAtomic).not.toHaveBeenCalled();
  });
});

describe("guardian scope resolution unit tests", () => {
  beforeEach(() => {
    vi.mocked(hasMinorGuardianDeclaration).mockResolvedValue(false);
  });

  it("requires collection_shared scope for recurring birthday minor at init", async () => {
    const block = await requireGuardianForCollectionInit(stagingEnv(), ENTITLEMENT_ID, {
      mechanism: "RECURRING",
      templateConfig: { recurring_type: "birthday" },
      sharedRecipientContext: {
        relationship: "My partner",
        recipient_name: "Alex",
        recipient_is_minor: true,
      },
    });
    expect(block?.status).toBe(403);
    expect(hasMinorGuardianDeclaration).toHaveBeenCalledWith(
      expect.anything(),
      ENTITLEMENT_ID,
      "collection_shared",
    );
  });

  it("uses date of birth for recurring birthday init even when the minor flag says no", async () => {
    const block = await requireGuardianForCollectionInit(stagingEnv(), ENTITLEMENT_ID, {
      mechanism: "RECURRING",
      templateConfig: { recurring_type: "birthday" },
      baseDate: "2014-04-02",
      sharedRecipientContext: {
        relationship: "My daughter",
        recipient_name: "Emma",
        recipient_is_minor: false,
      },
    });
    expect(block?.status).toBe(403);
  });

  it("does not require a guardian for an adult recurring birthday date of birth", async () => {
    vi.mocked(hasMinorGuardianDeclaration).mockClear();
    const block = await requireGuardianForCollectionInit(stagingEnv(), ENTITLEMENT_ID, {
      mechanism: "RECURRING",
      templateConfig: { recurring_type: "birthday" },
      baseDate: "1990-04-02",
      sharedRecipientContext: {
        relationship: "My partner",
        recipient_name: "Alex",
        recipient_is_minor: true,
      },
    });
    expect(block).toBeNull();
    expect(hasMinorGuardianDeclaration).not.toHaveBeenCalled();
  });

  it("uses the collection date of birth when sealing a recurring birthday letter", async () => {
    const block = await requireGuardianForSlotOperation(stagingEnv(), ENTITLEMENT_ID, {
      slotId: SLOT_ID,
      collectionMechanism: "RECURRING",
      templateConfig: { recurring_type: "birthday" },
      collectionBaseDate: "2014-04-02",
      recipientContext: {
        relationship: "My daughter",
        recipient_name: "Emma",
        recipient_is_minor: false,
      },
    });
    expect(block?.status).toBe(403);
    expect(hasMinorGuardianDeclaration).toHaveBeenCalledWith(
      expect.anything(),
      ENTITLEMENT_ID,
      "collection_shared",
    );
  });

  it("requires slot scope for SINGLE minor at seal", async () => {
    const block = await requireGuardianForSlotOperation(stagingEnv(), ENTITLEMENT_ID, {
      slotId: SLOT_ID,
      collectionMechanism: "SINGLE",
      recipientContext: {
        relationship: "My son",
        recipient_name: "Leo",
        recipient_is_minor: true,
      },
    });
    expect(block?.status).toBe(403);
    expect(hasMinorGuardianDeclaration).toHaveBeenCalledWith(
      expect.anything(),
      ENTITLEMENT_ID,
      `slot:${SLOT_ID}`,
    );
  });
});
