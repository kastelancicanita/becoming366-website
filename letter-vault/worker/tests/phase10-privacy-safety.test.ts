import { describe, expect, it, vi } from "vitest";
import {
  buildFutureDeliveryHtml,
  buildFutureDeliveryText,
} from "../src/email/templates/future-delivery";
import {
  isExplicitMinorRecipientContext,
  MINOR_GUARDIAN_SCOPE_COLLECTION,
  minorGuardianScopeForSlot,
  PURCHASER_POLICY_VERSION,
  RECIPIENT_DELIVERY_PRIVACY_HEADING,
  RECIPIENT_DELIVERY_SOURCE_HEADING,
  RECIPIENT_IS_MINOR_FIELD,
} from "../src/lib/privacy-policy-constants";
import {
  handleVaultAcceptMinorGuardian,
  handleVaultAcceptPurchaserPolicy,
  handleVaultPrivacyStatus,
} from "../src/routes/privacy";
import type { Env } from "../src/env";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: null, error: null })),
        })),
      })),
      upsert: vi.fn(async () => ({ error: null })),
    })),
  })),
}));

const stagingEnv = {
  VAULT_ENV: "staging",
  SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "key",
  LETTER_VAULT_UI_BASE_URL: "https://preview.example.com",
} as Env;

const letterVaultRoot = join(__dirname, "..", "..");

describe("privacy policy constants", () => {
  it("uses version identifiers for audit", () => {
    expect(PURCHASER_POLICY_VERSION).toBe("2026-09-v1");
  });

  it("uses explicit minor flag not relationship inference", () => {
    expect(
      isExplicitMinorRecipientContext({ relationship: "My daughter" }),
    ).toBe(false);
    expect(
      isExplicitMinorRecipientContext({
        relationship: "My daughter",
        [RECIPIENT_IS_MINOR_FIELD]: true,
      }),
    ).toBe(true);
  });

  it("scopes guardian declarations by slot or collection", () => {
    expect(MINOR_GUARDIAN_SCOPE_COLLECTION).toBe("collection_shared");
    expect(minorGuardianScopeForSlot("abc-123")).toBe("slot:abc-123");
  });
});

describe("future delivery recipient privacy notice", () => {
  const input = {
    letterBodyPlaintext: "Hello",
    deliveryDateFormatted: "January 1, 2027",
    recipientPrivacyNoticeUrl:
      "https://preview.example.com/privacy-safety/#recipient-privacy",
  };

  it("includes privacy layer after letter body for non-myself delivery", () => {
    const html = buildFutureDeliveryHtml({ ...input, variant: "other" });
    const text = buildFutureDeliveryText({ ...input, variant: "other" });
    const bodyIdx = html.indexOf("Hello");
    const whyIdx = html.indexOf(RECIPIENT_DELIVERY_PRIVACY_HEADING);
    expect(whyIdx).toBeGreaterThan(-1);
    expect(bodyIdx).toBeLessThan(whyIdx);
    expect(html).toContain(RECIPIENT_DELIVERY_SOURCE_HEADING);
    expect(html).toContain("Recipient Privacy Notice");
    expect(html).not.toMatch(/utm_|tracking|newsletter|discount/i);
    expect(text).toContain(RECIPIENT_DELIVERY_PRIVACY_HEADING);
  });

  it("omits recipient privacy block for myself delivery", () => {
    const html = buildFutureDeliveryHtml({ ...input, variant: "myself" });
    expect(html).not.toContain(RECIPIENT_DELIVERY_PRIVACY_HEADING);
  });
});

describe("vault privacy routes", () => {
  it("requires vault session for privacy status", async () => {
    const res = await handleVaultPrivacyStatus(
      new Request("https://example.com/v1/vault/privacy/status"),
      stagingEnv,
    );
    expect(res.status).toBe(401);
  });

  it("requires vault session for purchaser accept", async () => {
    const res = await handleVaultAcceptPurchaserPolicy(
      new Request(
        "https://example.com/v1/vault/privacy/accept-purchaser-policy",
        { method: "POST" },
      ),
      stagingEnv,
    );
    expect(res.status).toBe(401);
  });

  it("requires scope_key for minor guardian accept", async () => {
    const res = await handleVaultAcceptMinorGuardian(
      new Request(
        "https://example.com/v1/vault/privacy/accept-minor-guardian",
        {
          method: "POST",
          body: JSON.stringify({
            guardian_declaration_accepted: true,
          }),
        },
      ),
      stagingEnv,
    );
    expect(res.status).toBe(401);
  });
});

describe("privacy safety public copy", () => {
  it("privacy page contains final sections not placeholders", () => {
    const html = readFileSync(
      join(letterVaultRoot, "privacy-safety", "index.html"),
      "utf8",
    );
    expect(html).toContain("Privacy &amp; Data");
    expect(html).toContain("Recipient Privacy");
    expect(html).toContain("Surprise Delivery Rules");
    expect(html).toContain("Letter Content Rules");
    expect(html).not.toContain("will be published here");
    expect(html).not.toContain("[LEGAL BUSINESS ADDRESS]");
    expect(html).not.toContain("[BUSINESS IDENTIFIER IF REQUIRED]");
    expect(html).toContain("A DIGITAL, obrt za usluge i izdava");
    expect(html).toContain("Sv. Martina 105");
    expect(html).toContain("Podstrana");
  });

  it("app.js does not infer minor from My daughter or My son labels", () => {
    const appJs = readFileSync(join(letterVaultRoot, "js", "app.js"), "utf8");
    expect(appJs).not.toMatch(
      /isMinorRecipientRelationship|My daughter.*minor|minor.*My daughter/i,
    );
    expect(appJs).toContain("Is this person under 18?");
    expect(appJs).toContain("recipient_is_minor");
  });

  it("has no prohibited affirmative security claims in vault UI", () => {
    const indexHtml = readFileSync(
      join(letterVaultRoot, "app", "index.html"),
      "utf8",
    );
    const appJs = readFileSync(join(letterVaultRoot, "js", "app.js"), "utf8");
    const combined = indexHtml + appJs;
    expect(combined.toLowerCase()).not.toMatch(
      /(?<!not a )zero[- ]knowledge/,
    );
    expect(combined.toLowerCase()).not.toMatch(
      /(?<!not an )end-to-end encrypted/,
    );
    expect(combined.toLowerCase()).not.toContain("nobody can read");
    expect(combined.toLowerCase()).not.toContain("guaranteed delivery");
  });
});

describe("global minor recipient rule — all products", () => {
  const appJs = readFileSync(join(letterVaultRoot, "js", "app.js"), "utf8");
  const indexHtml = readFileSync(
    join(letterVaultRoot, "app", "index.html"),
    "utf8",
  );

  const guardianExplainer =
    "If you are not this child&rsquo;s parent or legal guardian, you won&rsquo;t be able to create a Letter Vault delivery for them while they are under 18.";

  it("guardian modal includes legal-guardian explainer", () => {
    expect(indexHtml).toContain(guardianExplainer);
    expect(
      indexHtml.match(
        /If you are not this child&rsquo;s parent or legal guardian/g,
      )?.length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("YES in age modal always routes through guardian confirmation", () => {
    expect(appJs).toContain("handleAgeModalYes");
    expect(appJs).toMatch(
      /function handleAgeModalYes\(\)[\s\S]*requireMinorGuardianIfNeeded/,
    );
    expect(appJs).toMatch(
      /recipient-age-modal-yes[\s\S]*handleAgeModalYes/,
    );
    expect(appJs).not.toMatch(
      /recipient-age-modal-yes[\s\S]*resolveAgeModalChoice\(true\)/,
    );
  });

  it("guardian confirmation blocks without checkbox", () => {
    expect(appJs).toContain("submitMinorGuardianConfirmation");
    expect(appJs).toContain(
      "Please confirm you are the parent or legal guardian.",
    );
    expect(appJs).toMatch(
      /function requireMinorGuardianIfNeeded[\s\S]*showRecipientAgeModalGuardianView/,
    );
    const requireGuardianFn =
      appJs.match(
        /function requireMinorGuardianIfNeeded\([\s\S]*?\n  \}/,
      )?.[0] ?? "";
    expect(requireGuardianFn).not.toContain("hasMinorGuardianFor");
  });

  it("guardian view offers choose-different-recipient without storing acceptance", () => {
    expect(indexHtml).toContain(
      'id="btn-recipient-age-modal-guardian-choose-recipient"',
    );
    expect(indexHtml).toContain("← CHOOSE A DIFFERENT RECIPIENT");
    expect(appJs).toContain("chooseDifferentRecipientFromMinorGuardian");
    const chooseRecipientFn =
      appJs.match(
        /function chooseDifferentRecipientFromMinorGuardian\([\s\S]*?\n  \}/,
      )?.[0] ?? "";
    expect(chooseRecipientFn).toContain("clearPendingMinorGuardianConfirmation");
    expect(chooseRecipientFn).not.toContain("accept-minor-guardian");
    expect(chooseRecipientFn).not.toContain("resetRecipientAgeModalViews");
    expect(chooseRecipientFn).toContain('showStep("step-recipient")');
    expect(chooseRecipientFn).toContain('showStep("step-collection-init")');
    expect(chooseRecipientFn).toContain('showStep("step-collection-recipient-setup")');
  });

  it("SINGLE non-Myself uses age modal before continuing", () => {
    expect(appJs).toMatch(
      /function startSingleFlow[\s\S]*setupRecipientStep\(false\)/,
    );
    expect(appJs).toMatch(
      /function continueFromRecipientStep[\s\S]*showRecipientAgePanel\("recipient-age-panel"/,
    );
    expect(appJs).toMatch(
      /r\.label === "Myself"[\s\S]*showStep\("step-date"\)/,
    );
  });

  it("FIXED_MILESTONES gates milestone ages after DOB minor check", () => {
    expect(appJs).toContain("isCurrentlyUnder18FromDob");
    expect(appJs).toContain("maybeRevealFixedMilestonesMilestonePicker");
    expect(appJs).toContain("onFixedMilestonesDobChange");
    expect(appJs).not.toContain("continueFixedMilestonesCollectionInit");
    const revealFn =
      appJs.match(
        /function maybeRevealFixedMilestonesMilestonePicker\([\s\S]*?\n  \}/,
      )?.[0] ?? "";
    expect(revealFn).toMatch(/isCurrentlyUnder18FromDob[\s\S]*setupMilestoneAgePicker/);
    expect(revealFn).toMatch(
      /showCollectionInitGuardianModal[\s\S]*setupMilestoneAgePicker/,
    );
    expect(revealFn).not.toContain('showRecipientAgePanel("collection-init-age-panel"');
    expect(appJs).toMatch(
      /function onFixedMilestonesDobChange[\s\S]*maybeRevealFixedMilestonesMilestonePicker[\s\S]*function setupMilestoneAgePicker/,
    );
    expect(appJs).toContain("collectionMinorScopeKey()");
    expect(appJs).toContain('"collection_shared"');
  });

  it("RECURRING birthday init uses the date of birth for the guardian gate", () => {
    expect(appJs).toContain("function maybeRevealBirthdayRecurringPreview()");
    const reveal = appJs.slice(
      appJs.indexOf("function maybeRevealBirthdayRecurringPreview()"),
      appJs.indexOf("async function loadRecurringPreview()"),
    );
    expect(reveal).toContain("isCurrentlyUnder18FromDob");
    expect(reveal).toContain("showCollectionInitGuardianModal");
    expect(reveal).not.toContain("showRecipientAgePanel");
  });

  it("RECURRING anniversary My partner gates setup before anniversary fields", () => {
    expect(appJs).toContain("isAnniversaryPartnerInitFlow");
    expect(indexHtml).toContain("IS YOUR PARTNER 18 OR OLDER?");
    expect(appJs).toContain("handleAnniversaryPartnerAgeYes");
    expect(appJs).toContain("handleAnniversaryPartnerAgeNo");
    expect(appJs).toContain("chooseDifferentRecipientFromAnniversaryPartnerBlocked");
    expect(indexHtml).toContain('id="recipient-age-modal-partner-age-view"');
    expect(indexHtml).toContain('id="recipient-age-modal-partner-blocked-view"');
    expect(indexHtml).toContain(
      "The Letter Vault cannot create an Anniversary delivery for a partner who is under 18.",
    );
    const partnerBlockedHtml =
      indexHtml.match(
        /id="recipient-age-modal-partner-blocked-view"[\s\S]*?id="recipient-age-modal-guardian-view"/,
      )?.[0] ?? "";
    expect(partnerBlockedHtml).not.toContain("recipient-age-modal-guardian-check");
    const partnerYesFn =
      appJs.match(/function handleAnniversaryPartnerAgeYes\([\s\S]*?\n  \}/)?.[0] ??
      "";
    expect(partnerYesFn).toContain("setAnniversarySetupFieldsVisible(true)");
    expect(partnerYesFn).not.toContain("requireMinorGuardianIfNeeded");
    const partnerNoFn =
      appJs.match(/function handleAnniversaryPartnerAgeNo\([\s\S]*?\n  \}/)?.[0] ??
      "";
    expect(partnerNoFn).toContain("showAnniversaryPartnerBlockedView");
    expect(partnerNoFn).not.toContain("requireMinorGuardianIfNeeded");
    const refreshInitDisplayFn =
      appJs.match(/function refreshCollectionInitRecipientDisplay\([\s\S]*?\n  \}/)?.[0] ??
      "";
    expect(refreshInitDisplayFn).toMatch(
      /state\.collectionInitRecipient === "Myself"[\s\S]*setAnniversarySetupFieldsVisible\(true\)/,
    );
    const maybePromptFn =
      appJs.match(/function maybePromptAnniversaryPartnerAgeGate\([\s\S]*?\n  \}/)?.[0] ??
      "";
    expect(maybePromptFn).toMatch(
      /anniversaryPartnerAgeConfirmed18Plus[\s\S]*setAnniversarySetupFieldsVisible\(true\)/,
    );
    expect(maybePromptFn).toMatch(
      /anniversaryPartnerAgeBlocked[\s\S]*showAnniversaryPartnerBlockedView/,
    );
  });

  it("predefined collection re-entry asks age before save", () => {
    expect(appJs).toMatch(
      /btn-collection-recipient-save[\s\S]*showRecipientAgePanel\("collection-recipient-age-panel"/,
    );
  });

  it("FREE_COLLECTION asks age per slot independently", () => {
    expect(appJs).toMatch(
      /function isFreeCollectionRecipientFlow[\s\S]*FREE_COLLECTION/,
    );
    expect(appJs).toMatch(
      /function openFreeCollectionSlot[\s\S]*setupRecipientStep\(true/,
    );
    expect(appJs).toMatch(
      /function continueFromRecipientStep[\s\S]*isFreeCollectionRecipientFlow[\s\S]*showRecipientAgePanel\("recipient-age-panel"/,
    );
    expect(appJs).toMatch(
      /function currentSlotMinorScopeKey[\s\S]*slot:/,
    );
  });

  it("MYSELF flows skip age question and guardian", () => {
    expect(appJs).toMatch(
      /function showRecipientAgePanel[\s\S]*state\.recipient === "Myself"[\s\S]*afterDecision\(\)/,
    );
    expect(appJs).toMatch(
      /ctx\.relationship === "Myself"[\s\S]*collectionRecipientIsMinor = false/,
    );
  });

  it("minor status comes from explicit YES/NO not relationship labels", () => {
    expect(appJs).not.toMatch(
      /relationship === "My daughter"[\s\S]{0,120}recipient_is_minor\s*=\s*true/,
    );
    expect(appJs).not.toMatch(
      /relationship === "My son"[\s\S]{0,120}recipient_is_minor\s*=\s*true/,
    );
    expect(appJs).toContain("state.recipientIsMinor = isMinor");
    expect(appJs).toContain("state.collectionRecipientIsMinor = isMinor");
  });
});
