/** Client-side vault session reuse rules (mirrored in letter-vault/js/app.js). */

export const VAULT_SESSION_STORE_KEY = "lv_vault_session_v1";

export type StoredVaultSession = {
  session: string;
  entitlementId: string;
  purchaserEmail: string;
  lastStep: string | null;
  currentSlotId: string | null;
  lastPublicLetterId: string | null;
  flowMode: string | null;
};

export function serializeVaultSession(data: StoredVaultSession): string {
  return JSON.stringify(data);
}

export function parseVaultSession(raw: string | null): StoredVaultSession | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<StoredVaultSession>;
    if (typeof data.session !== "string" || !data.session) return null;
    if (typeof data.entitlementId !== "string" || !data.entitlementId) return null;
    return {
      session: data.session,
      entitlementId: data.entitlementId,
      purchaserEmail:
        typeof data.purchaserEmail === "string" ? data.purchaserEmail : "",
      lastStep: typeof data.lastStep === "string" ? data.lastStep : null,
      currentSlotId:
        typeof data.currentSlotId === "string" ? data.currentSlotId : null,
      lastPublicLetterId:
        typeof data.lastPublicLetterId === "string"
          ? data.lastPublicLetterId
          : null,
      flowMode: typeof data.flowMode === "string" ? data.flowMode : null,
    };
  } catch {
    return null;
  }
}
