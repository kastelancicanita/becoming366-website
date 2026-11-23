import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectionSlotsAreComplete } from "../src/lib/collection-init";
import type { Env } from "../src/env";
import { handleVaultCollectionInit, VAULT_SESSION_HEADER } from "../src/routes/vault";
import { VaultWriteError } from "../src/db/vault";

const ENTITLEMENT_ID = "00000000-0000-4000-8000-000000000201";
const COLLECTION_ID = "00000000-0000-4000-8000-000000000401";
const LETTER_VAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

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
  };
});

import { hasPurchaserPolicyAcceptance } from "../src/db/privacy-acceptance";
import {
  countSlotsForEntitlement,
  fetchCollectionByEntitlement,
  fetchEntitlementProduct,
  fetchSlotsForEntitlement,
  initCollectionAtomic,
  insertCollection,
  insertSlots,
  validateVaultSession,
} from "../src/db/vault";

type StoredCollection = {
  id: string;
  entitlement_id: string;
  slot_count: number;
  initialized_at: string;
};

type StoredSlot = {
  id: string;
  entitlement_id: string;
  collection_id: string | null;
  slot_index: number;
  moment_label: string | null;
  recipient_context: Record<string, unknown> | null;
  sender_display_name: string | null;
  delivery_at: string | null;
  delivery_timezone: string;
  slot_status: string;
  letter_id: null;
};

const store: { collection: StoredCollection | null; slots: StoredSlot[] } = {
  collection: null,
  slots: [],
};

function stagingEnv(): Env {
  return { VAULT_ENV: "staging" };
}

function initRequest(): Promise<Response> {
  return handleVaultCollectionInit(
    new Request("https://example.com/v1/vault/collection/init", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [VAULT_SESSION_HEADER]: "valid-session-token",
      },
      body: "{}",
    }),
    stagingEnv(),
  );
}

function slot(index: number, collectionId = COLLECTION_ID): StoredSlot {
  return {
    id: `00000000-0000-4000-8000-00000000041${index}`,
    entitlement_id: ENTITLEMENT_ID,
    collection_id: collectionId,
    slot_index: index,
    moment_label: `Letter ${index}`,
    recipient_context: null,
    sender_display_name: null,
    delivery_at: null,
    delivery_timezone: "UTC",
    slot_status: "UNWRITTEN",
    letter_id: null,
  };
}

function uniqueConflict(): VaultWriteError {
  return new VaultWriteError(
    'duplicate key value violates unique constraint "letter_vault_collections_entitlement_id_key"',
    "23505",
    "Key (entitlement_id) already exists",
  );
}

describe("collection slot completeness", () => {
  it("accepts one slot per planned index and rejects gaps or extras", () => {
    expect(collectionSlotsAreComplete(2, [slot(1), slot(2)], COLLECTION_ID)).toBe(true);
    expect(collectionSlotsAreComplete(2, [slot(1)], COLLECTION_ID)).toBe(false);
    expect(collectionSlotsAreComplete(2, [], COLLECTION_ID)).toBe(false);
    expect(collectionSlotsAreComplete(2, [slot(1), slot(3)], COLLECTION_ID)).toBe(false);
    expect(collectionSlotsAreComplete(2, [slot(1), slot(2), slot(3)], COLLECTION_ID)).toBe(
      false,
    );
    expect(
      collectionSlotsAreComplete(1, [slot(1, "00000000-0000-4000-8000-000000000499")], COLLECTION_ID),
    ).toBe(false);
  });
});

describe("concurrent collection init", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.collection = null;
    store.slots = [];
    vi.mocked(validateVaultSession).mockResolvedValue({ entitlement_id: ENTITLEMENT_ID });
    vi.mocked(hasPurchaserPolicyAcceptance).mockResolvedValue(true);
    vi.mocked(fetchEntitlementProduct).mockResolvedValue({
      id: ENTITLEMENT_ID,
      purchaser_email: "buyer@example.com",
      status: "active",
      letters_allowed: 2,
      letters_used: 0,
      product_type: "COLLECTION",
      collection_mechanism: "FREE_COLLECTION",
      display_title: "Two letters",
      template_key: null,
      template_config: null,
    });
    vi.mocked(fetchCollectionByEntitlement).mockImplementation(async () => store.collection as never);
    vi.mocked(fetchSlotsForEntitlement).mockImplementation(async () => store.slots as never);
    vi.mocked(countSlotsForEntitlement).mockImplementation(async () => store.slots.length);
    vi.mocked(insertCollection).mockRejectedValue(new Error("direct collection insert is not used"));
    vi.mocked(insertSlots).mockRejectedValue(new Error("direct slot insert is not used"));
    vi.mocked(initCollectionAtomic).mockImplementation(async (_env, row) => {
      if (row.entitlementId !== ENTITLEMENT_ID) {
        throw new VaultWriteError("entitlement_not_found", "P0001", null);
      }
      if (row.slots.some((item) => "entitlement_id" in item || "collection_id" in item)) {
        throw new VaultWriteError("slot_field_not_allowed", "P0001", null);
      }
      if (row.slots.length !== 2) {
        throw new VaultWriteError("slot_count_mismatch", "P0001", null);
      }
      if (store.collection) throw uniqueConflict();
      store.collection = {
        id: COLLECTION_ID,
        entitlement_id: row.entitlementId,
        slot_count: row.slots.length,
        initialized_at: "2026-10-16T00:00:00.000Z",
      };
      store.slots = row.slots.map((item) =>
        slot(item.slot_index),
      );
      return COLLECTION_ID;
    });
  });

  it("commits the collection and every slot in one call, then returns the existing row to the loser", async () => {
    let calls = 0;
    let releaseStarted = () => {};
    const bothStarted = new Promise<void>((resolve) => {
      releaseStarted = resolve;
    });
    let unlock = () => {};
    const lock = new Promise<void>((resolve) => {
      unlock = resolve;
    });

    vi.mocked(initCollectionAtomic).mockImplementation(async (_env, row) => {
      calls += 1;
      const call = calls;
      if (calls === 2) releaseStarted();
      await lock;
      if (call === 1) {
        store.collection = {
          id: COLLECTION_ID,
          entitlement_id: row.entitlementId,
          slot_count: row.slots.length,
          initialized_at: "2026-10-16T00:00:00.000Z",
        };
        store.slots = row.slots.map((item) => slot(item.slot_index));
        return COLLECTION_ID;
      }
      throw uniqueConflict();
    });

    const pending = [initRequest(), initRequest()];
    await bothStarted;
    expect(store.collection).toBeNull();
    expect(store.slots).toHaveLength(0);
    unlock();

    const both = await Promise.all(pending);
    const bodies = await Promise.all(
      both.map(async (res) => ({
        status: res.status,
        json: (await res.json()) as {
          code?: string;
          already_initialized?: boolean;
          slots?: unknown[];
          message?: string;
        },
      })),
    );
    expect(bodies.every((body) => body.status === 200)).toBe(true);
    expect(bodies.every((body) => body.json.slots?.length === 2)).toBe(true);
    expect(bodies.filter((body) => body.json.already_initialized === true)).toHaveLength(1);
    expect(JSON.stringify(bodies)).not.toMatch(/duplicate key|23505|entitlement_id_key/i);
    expect(initCollectionAtomic).toHaveBeenCalledTimes(2);
    expect(insertCollection).not.toHaveBeenCalled();
    expect(insertSlots).not.toHaveBeenCalled();
  });

  it("returns the finished collection after a unique conflict once every slot is stored", async () => {
    let reads = 0;
    store.collection = {
      id: COLLECTION_ID,
      entitlement_id: ENTITLEMENT_ID,
      slot_count: 2,
      initialized_at: "2026-10-16T00:00:00.000Z",
    };
    store.slots = [slot(1), slot(2)];
    vi.mocked(countSlotsForEntitlement).mockResolvedValue(0);
    vi.mocked(fetchCollectionByEntitlement).mockImplementation(async () => {
      reads += 1;
      if (reads === 1) return null;
      return store.collection as never;
    });
    vi.mocked(initCollectionAtomic).mockRejectedValue(uniqueConflict());

    const res = await initRequest();
    const json = (await res.json()) as { already_initialized?: boolean; message?: string; slots?: unknown[] };
    expect(res.status).toBe(200);
    expect(json.already_initialized).toBe(true);
    expect(json.slots).toHaveLength(2);
    expect(JSON.stringify(json)).not.toMatch(/duplicate key|23505|entitlement_id_key/i);
    expect(insertCollection).not.toHaveBeenCalled();
    expect(insertSlots).not.toHaveBeenCalled();
  });

  it("does not present a collection with missing slots as initialized", async () => {
    store.collection = {
      id: COLLECTION_ID,
      entitlement_id: ENTITLEMENT_ID,
      slot_count: 2,
      initialized_at: "2026-10-16T00:00:00.000Z",
    };
    store.slots = [slot(1)];

    const incomplete = await initRequest();
    const incompleteJson = (await incomplete.json()) as { code?: string; message?: string };
    expect(incomplete.status).toBe(409);
    expect(incompleteJson.code).toBe("collection_init_in_progress");
    expect(incompleteJson.message).not.toMatch(/duplicate key|23505/i);
    expect(initCollectionAtomic).not.toHaveBeenCalled();
    expect(insertCollection).not.toHaveBeenCalled();
    expect(insertSlots).not.toHaveBeenCalled();

    store.slots = [slot(1), slot(2)];
    const ready = await initRequest();
    const readyJson = (await ready.json()) as { already_initialized?: boolean; slots?: unknown[] };
    expect(ready.status).toBe(200);
    expect(readyJson.already_initialized).toBe(true);
    expect(readyJson.slots).toHaveLength(2);
    expect(initCollectionAtomic).not.toHaveBeenCalled();
  });

  it("hides a plain unique-violation message when the slots are still missing", async () => {
    let reads = 0;
    store.collection = {
      id: COLLECTION_ID,
      entitlement_id: ENTITLEMENT_ID,
      slot_count: 2,
      initialized_at: "2026-10-16T00:00:00.000Z",
    };
    vi.mocked(fetchCollectionByEntitlement).mockImplementation(async () => {
      reads += 1;
      if (reads === 1) return null;
      return store.collection as never;
    });
    vi.mocked(initCollectionAtomic).mockRejectedValue(
      new Error(
        'duplicate key value violates unique constraint "letter_vault_collections_entitlement_id_key"',
      ),
    );

    const res = await initRequest();
    const json = (await res.json()) as { code?: string; message?: string };
    expect(res.status).toBe(409);
    expect(json.code).toBe("collection_init_in_progress");
    expect(json.message).not.toMatch(/duplicate key|23505|constraint/i);
    expect(insertSlots).not.toHaveBeenCalled();
  });

  it("does not keep a partial collection when the atomic call fails", async () => {
    vi.mocked(initCollectionAtomic).mockRejectedValue(
      new Error("insert into letter_vault_letter_slots failed"),
    );

    const res = await initRequest();
    const json = (await res.json()) as { message?: string };
    expect(res.status).toBe(500);
    expect(json.message).toBe("Could not create collection. Please try again.");
    expect(json.message).not.toMatch(/letter_vault_letter_slots|insert into/i);
    expect(store.collection).toBeNull();
    expect(store.slots).toHaveLength(0);
    expect(insertCollection).not.toHaveBeenCalled();
    expect(insertSlots).not.toHaveBeenCalled();
  });

  it("sends only this entitlement and the planned slot count, without foreign slot ids", async () => {
    const res = await initRequest();
    expect(res.status).toBe(200);
    const payload = vi.mocked(initCollectionAtomic).mock.calls[0][1];
    expect(payload.entitlementId).toBe(ENTITLEMENT_ID);
    expect(payload.slots).toHaveLength(2);
    expect(payload.slots.map((item) => item.slot_index).sort()).toEqual([1, 2]);
    for (const item of payload.slots) {
      expect(item).not.toHaveProperty("entitlement_id");
      expect(item).not.toHaveProperty("collection_id");
      expect(item).not.toHaveProperty("slot_status");
      expect(item).not.toHaveProperty("letter_id");
    }
  });

  it("hides an entitlement rejection from the database function", async () => {
    vi.mocked(initCollectionAtomic).mockRejectedValue(
      new VaultWriteError("entitlement_inactive", "P0001", null),
    );
    const res = await initRequest();
    const json = (await res.json()) as { message?: string };
    expect(res.status).toBe(401);
    expect(JSON.stringify(json)).not.toMatch(/entitlement_inactive|P0001/i);
    expect(store.collection).toBeNull();
  });
});

describe("collection init retry in the browser", () => {
  const appJs = readFileSync(join(LETTER_VAULT_ROOT, "js/app.js"), "utf8");

  it("retries a bounded number of times and does not open an unfinished collection", () => {
    const submit = appJs.slice(
      appJs.indexOf("function isCollectionInitInProgressResponse"),
      appJs.indexOf('$("btn-collection-init").addEventListener'),
    );
    expect(appJs).toContain("const COLLECTION_INIT_MAX_ATTEMPTS = 3");
    expect(submit).toContain("attempt <= COLLECTION_INIT_MAX_ATTEMPTS");
    expect(submit).toContain('res.json.code === "collection_init_in_progress"');
    expect(submit.indexOf("isCollectionInitInProgressResponse(res)")).toBeLessThan(
      submit.indexOf("showExistingCollectionIfPresent()"),
    );
    expect(submit).toContain("state.collectionInitInProgress = true");
    expect(submit).toContain("state.slots.length !== state.lettersAllowed");
    expect(submit).not.toContain("while (");

    const route = appJs.slice(
      appJs.indexOf("function routeAfterVaultSessionReady"),
      appJs.indexOf("async function tryRestoreVaultSession"),
    );
    expect(route.indexOf("state.collectionInitInProgress")).toBeLessThan(
      route.indexOf('showStep("step-collection")'),
    );
  });
});

describe("migration 025 atomic collection init", () => {
  const sql = readFileSync(
    join(LETTER_VAULT_ROOT, "migrations/025_collection_init_atomic.sql"),
    "utf8",
  );
  const body = sql.slice(sql.indexOf("as $$"), sql.indexOf("end;\n$$"));

  it("raises inside one function so a failed slot write rolls the collection back", () => {
    expect(body.length).toBeGreaterThan(100);
    expect(body).not.toMatch(/exception\s+when/i);
    expect(body).not.toMatch(/\bcommit\b/i);
    expect(body.indexOf("raise exception 'collection_already_exists'")).toBeLessThan(
      body.indexOf("insert into public.letter_vault_collections"),
    );
    expect(body.indexOf("get diagnostics v_inserted = row_count")).toBeGreaterThan(
      body.indexOf("insert into public.letter_vault_letter_slots"),
    );
    expect(body).toContain("if v_inserted <> v_allowed then");
    expect(body).not.toMatch(/update\s+public\.letter_vault_collections/i);
    expect(body).not.toMatch(/delete\s+from\s+public\.letter_vault_/i);
  });

  it("locks the entitlement and refuses another entitlement, the wrong product, or the wrong slot count", () => {
    expect(body).toContain("for update");
    expect(body).toContain("v_entitlement.status is distinct from 'active'");
    expect(body).toContain("v_entitlement.product_type <> 'COLLECTION'");
    expect(body).toContain("jsonb_array_length(p_slots) <> v_allowed");
    expect(body).toContain("v_entitlement.id");
    expect(body).toContain("slot_field_not_allowed");
    expect(body).toContain("using errcode = '23505'");
    expect(sql).toContain("security invoker");
    expect(sql).toContain("set search_path = pg_catalog, public");
    expect(sql).toContain(
      "revoke all on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) from public",
    );
    expect(sql).toContain(
      "revoke all on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) from anon",
    );
    expect(sql).toContain(
      "revoke all on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) from authenticated",
    );
    expect(sql).toContain(
      "grant execute on function public.letter_vault_init_collection_atomic(uuid, text, date, jsonb, jsonb) to service_role",
    );
  });
});
