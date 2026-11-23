import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { letterDeliveryEmailPublicFields } from "../src/lib/letter-delivery-display";
import {
  recurringTypeFromTemplateConfig,
  sharedRecipientComplete,
} from "../src/lib/predefined-collection";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const LETTER_VAULT_ROOT = join(TEST_DIR, "..", "..");
const WORKER_SRC = join(TEST_DIR, "..", "src");

function read(relativePath: string): string {
  return readFileSync(join(LETTER_VAULT_ROOT, relativePath), "utf8");
}

function readWorker(relativePath: string): string {
  return readFileSync(join(WORKER_SRC, relativePath), "utf8");
}

describe("C1/F4 predefined seal recipient context", () => {
  it("server seal uses collection shared_recipient_context for predefined", () => {
    const vaultRoutes = readWorker("routes/vault.ts");
    expect(vaultRoutes).toContain("sealRecipientContext = predefined");
    expect(vaultRoutes).toContain("collectionRow?.shared_recipient_context");
  });

  it("server PATCH stores authoritative collection recipient for predefined", () => {
    const vaultRoutes = readWorker("routes/vault.ts");
    expect(vaultRoutes).toContain("recipientContextForSlot = collection.shared_recipient_context");
  });

  it("client uses authoritativeRecipientContext for seal and PATCH", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("function authoritativeRecipientContext()");
    expect(appJs).toContain("sharedCollectionRecipientContext()");
    expect(appJs).toContain("authoritativeRecipientContext()");
    expect(appJs).not.toMatch(
      /slots\/.*seal[\s\S]{0,400}recipientContext\(\)/,
    );
  });
});

describe("C2 predefined magic-link management delivery state", () => {
  it("getLetterManagementMetadata resolves collection delivery for predefined", () => {
    const managementDb = readWorker("db/management.ts");
    expect(managementDb).toContain("resolveScheduledDeliveryRecipient");
    expect(managementDb).toContain("fetchPendingCollectionDeliveryChange");
    expect(managementDb).toContain("isPredefinedCollectionMechanism");
  });

  it("collection email on letter row empty still surfaces pending verification in public fields", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: null,
        delivery_email_verified_at: null,
        delivery_email_mode: null,
      },
      "child@example.com",
    );
    expect(fields.delivery_email_pending_verification).toBe(true);
    expect(fields.has_delivery_email).toBe(false);
  });

  it("collection verified email resolves as Added when letter row is empty", () => {
    const fields = letterDeliveryEmailPublicFields(
      {
        recipient_email: "child@example.com",
        delivery_email_verified_at: "2026-09-10T12:00:00.000Z",
        delivery_email_mode: "verified",
      },
      null,
    );
    expect(fields.has_delivery_email).toBe(true);
    expect(fields.delivery_email_pending_verification).toBe(false);
  });
});

describe("F1 management collection email guard", () => {
  it("management delivery-email request enforces sharedRecipientComplete", () => {
    const managementRoutes = readWorker("routes/management.ts");
    expect(managementRoutes).toContain("sharedRecipientComplete");
    expect(managementRoutes).toContain(
      "Please set who this collection is for before adding a delivery email.",
    );
  });

  it("sharedRecipientComplete requires relationship and name except Myself", () => {
    expect(sharedRecipientComplete({ relationship: "My son" })).toBe(false);
    expect(sharedRecipientComplete({ relationship: "Myself" })).toBe(true);
    expect(
      sharedRecipientComplete({
        relationship: "My son",
        recipient_name: "Mario",
      }),
    ).toBe(true);
  });
});

describe("F2 predefined slot routing", () => {
  it("routes FIXED_MILESTONES and RECURRING through predefined flow regardless of delivery_at", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("function slotUsesPredefinedFlow()");
    expect(appJs).toContain("isPredefinedCollection()");
    expect(appJs).toContain("if (slotUsesPredefinedFlow()) openPredefinedSlot(slot)");
    expect(appJs).not.toContain("slotDateIsPredefined");
  });
});

describe("F3 predefined review FOR display", () => {
  it("review For uses collection recipient not milestone label alone", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("isPredefinedCollectionWrite()");
    expect(appJs).toContain('review-summary-label">Occasion');
    const reviewBlock = appJs.slice(
      appJs.indexOf('const forLabel = isPredefinedCollectionWrite()'),
      appJs.indexOf('const forLabel = isPredefinedCollectionWrite()') + 400,
    );
    expect(reviewBlock).toContain("sharedCollectionRecipientContext()");
    expect(reviewBlock).not.toContain("state.currentSlot.moment_label");
  });
});

describe("K1 recipient-aware pronouns", () => {
  it("removes hardcoded waiting for her from collection dashboard", () => {
    const appJs = read("js/app.js");
    expect(appJs).not.toContain("waiting for her");
    expect(appJs).toContain("recipientPronounObject");
    expect(appJs).toContain("collectionEmotionalLine");
  });
});

describe("K2 dashboard product title conflict", () => {
  it("predefined collection dashboard subtitle uses selected recipient headline", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("function collectionDashboardSubtitle()");
    expect(appJs).toContain("predefinedCollectionHeadline(relationship)");
    const renderCollection = appJs.slice(
      appJs.indexOf("function renderCollection() {"),
      appJs.indexOf("function renderCollection() {") + 400,
    );
    expect(renderCollection).toContain("collectionDashboardSubtitle()");
    expect(renderCollection).not.toContain("state.displayTitle");
  });
});

describe("K3/K4 recurring init copy and template config", () => {
  it("uses template_config.recurring_type not displayTitle regex", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("state.templateConfig?.recurring_type");
    const recurringBranch = appJs.slice(
      appJs.indexOf('} else if (state.mechanism === "RECURRING")'),
      appJs.indexOf('} else if (state.mechanism === "RECURRING")') + 1200,
    );
    expect(recurringBranch).not.toContain("displayTitle");
    expect(recurringBranch).toContain("recurringInitCopy");
  });

  it("recurringTypeFromTemplateConfig reads structured config", () => {
    expect(recurringTypeFromTemplateConfig({ recurring_type: "anniversary" })).toBe(
      "anniversary",
    );
    expect(recurringTypeFromTemplateConfig({ recurring_type: "birthday" })).toBe(
      "birthday",
    );
    expect(recurringTypeFromTemplateConfig(null)).toBe("birthday");
  });

  it("refreshCollectionInitRecipientDisplay updates RECURRING copy on recipient change", () => {
    const appJs = read("js/app.js");
    const refreshFn = appJs.slice(
      appJs.indexOf("function refreshCollectionInitRecipientDisplay"),
      appJs.indexOf("function refreshCollectionInitRecipientDisplay") + 600,
    );
    expect(refreshFn).toContain('state.mechanism === "RECURRING"');
    expect(refreshFn).toContain("recurringInitCopy(relationship)");
  });

  it("enter and state API expose template_config", () => {
    const vaultRoutes = readWorker("routes/vault.ts");
    expect(vaultRoutes).toContain("template_config: row.template_config");
  });
});

describe("K5/K6 single flow copy", () => {
  it("new seals require visible delivery fields (no add-later choice)", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("function ensureReviewDeliveryFieldsVisible()");
    expect(appJs).toContain("secure management link");
    expect(appJs).not.toContain("function reviewDeliveryLaterHint()");
    expect(appJs).not.toContain("function syncReviewDeliveryCopy()");
  });

  it("seal delivery email error uses single-appropriate fallback", () => {
    const appJs = read("js/app.js");
    expect(appJs).toContain("function sealDeliveryEmailErrorFallback()");
    expect(appJs).toContain("sealDeliveryEmailErrorFallback()");
  });
});

describe("K7 collection delivery management copy", () => {
  it("manage delivery intro switches between letter and collection", () => {
    const manageJs = read("js/manage.js");
    expect(manageJs).toContain("function updateManageDeliveryIntro()");
    expect(manageJs).toContain("letters in this collection");
    expect(manageJs).toContain("manage-delivery-sub");
  });

  it("app/index.html provides manage-delivery-sub hook", () => {
    const html = read("app/index.html");
    expect(html).toContain('id="manage-delivery-sub"');
  });
});
