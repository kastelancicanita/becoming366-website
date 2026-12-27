import type { Env, VaultEnvironment } from "../env";
import { getVaultEnvironment } from "../env";
import {
  BOOK_PRODUCT_ID,
  BOOK_SANDBOX_PRICE_ID,
} from "./book-product";
import { configuredBookPriceId } from "./book-checkout-session";

export type ShopProductType = "single" | "bundle";

export type ShopFile = {
  key: string;
  label: string;
};

export type ShopProduct = {
  id: string;
  name: string;
  short_description: string | null;
  price_eur: number | null;
  stripe_price_id: string | null;
  type: ShopProductType;
  file_keys: ShopFile[];
  includes: string[];
  active: boolean;
  sort_order: number;
  email_note: string | null;
  email_subject: string | null;
};

/** Exact checkbox sentence. The Worker stores this text, not a browser paraphrase. */
export const SHOP_DIGITAL_CONSENT_TEXT =
  "I want immediate access to the digital files and I understand that I lose my 14-day right of withdrawal once the download is available.";

/** One line in the download email that confirms the recorded consent. */
export const SHOP_CONSENT_EMAIL_LINE =
  "You asked for immediate access to the digital files and confirmed that you lose your 14-day right of withdrawal once the download is available.";

export const SHOP_DOWNLOAD_HELP_LINE =
  "If your link has expired or you lost your files, email us from your purchase email and we will send a new link.";

export type ShopConsent = {
  consent_given: true;
  consent_text: string;
  consent_at: string;
};

/** Browser must send the exact sentence and consent_given true. The Worker stamps consent_at. */
export function shopConsentAccepted(body: unknown): boolean {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return false;
  const record = body as Record<string, unknown>;
  return record.consent_given === true && record.consent_text === SHOP_DIGITAL_CONSENT_TEXT;
}

export function shopConsentMetadata(now = new Date()): Record<string, string> {
  return {
    consent_given: "true",
    consent_text: SHOP_DIGITAL_CONSENT_TEXT,
    consent_at: now.toISOString(),
  };
}

export type ShopOrderStatus = "paid" | "fulfilled";

export type ShopOrder = {
  id: string;
  product_id: string;
  customer_email: string;
  stripe_session_id: string;
  amount_eur: number;
  status: ShopOrderStatus;
  consent_given: boolean;
  consent_text: string;
  consent_at: string;
};

export type ShopCatalogStore = {
  listActiveProducts(): Promise<ShopProduct[]>;
  getProduct(id: string): Promise<ShopProduct | null>;
  getOrderBySession(sessionId: string): Promise<ShopOrder | null>;
  insertPaidOrder(order: {
    product_id: string;
    customer_email: string;
    stripe_session_id: string;
    amount_eur: number;
    consent_given: boolean;
    consent_text: string;
    consent_at: string;
  }): Promise<ShopOrder>;
  markOrderFulfilled(sessionId: string): Promise<void>;
};

export type PublicShopProduct = {
  id: string;
  name: string;
  short_description: string | null;
  price_eur: number;
  type: ShopProductType;
};

const PRODUCT_ID = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
const PRICE_ID = /^price_[A-Za-z0-9]+$/;
const FILE_KEY = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,240}$/;

export function isShopProductId(value: string): boolean {
  return PRODUCT_ID.test(value);
}

export function isPrivateFileKey(value: string): boolean {
  return FILE_KEY.test(value) && !value.includes("..") && !value.startsWith("/") && !value.includes("//");
}

export function priceEurToCents(priceEur: number): number | null {
  if (!Number.isFinite(priceEur) || priceEur <= 0) return null;
  const cents = Math.round(priceEur * 100);
  if (!Number.isSafeInteger(cents) || cents < 1) return null;
  if (Math.abs(priceEur * 100 - cents) > 0.001) return null;
  return cents;
}

export function publicShopProduct(product: ShopProduct): PublicShopProduct | null {
  if (!product.active || product.price_eur == null) return null;
  const cents = priceEurToCents(product.price_eur);
  if (cents == null) return null;
  return {
    id: product.id,
    name: product.name,
    short_description: product.short_description,
    price_eur: cents / 100,
    type: product.type,
  };
}

function stripeKeyMatches(environment: VaultEnvironment, secretKey: string): boolean {
  if (environment === "production") {
    return secretKey.startsWith("sk_live_") || secretKey.startsWith("rk_live_");
  }
  return secretKey.startsWith("sk_test_") || secretKey.startsWith("rk_test_");
}

/**
 * Price used for a new Checkout Session.
 * The browser never sends a price. Production refuses the sandbox book price.
 * The book may still use the existing Worker price secret until the catalog row is updated.
 */
export function checkoutPriceIdForProduct(
  env: Env,
  environment: VaultEnvironment,
  product: ShopProduct,
): string | null {
  if (!product.active) return null;
  const secretKey = env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!stripeKeyMatches(environment, secretKey)) return null;
  if (environment === "production" && env.BOOK_SALES_ENABLED !== "true") return null;

  const catalogPrice = product.stripe_price_id?.trim() ?? "";
  if (PRICE_ID.test(catalogPrice) && catalogPrice !== BOOK_SANDBOX_PRICE_ID) {
    if (environment !== "production") return catalogPrice;
    return catalogPrice;
  }
  if (environment !== "production" && catalogPrice === BOOK_SANDBOX_PRICE_ID && product.id === BOOK_PRODUCT_ID) {
    return configuredBookPriceId(env, environment);
  }
  if (product.id === BOOK_PRODUCT_ID) {
    return configuredBookPriceId(env, environment);
  }
  return null;
}

export function fulfillmentPriceIdsForProduct(
  env: Env,
  environment: VaultEnvironment,
  product: ShopProduct,
): string[] {
  const ids = new Set<string>();
  const catalogPrice = product.stripe_price_id?.trim() ?? "";
  if (PRICE_ID.test(catalogPrice)) ids.add(catalogPrice);
  if (product.id === BOOK_PRODUCT_ID) {
    const bookPrice = configuredBookPriceId(env, environment);
    if (bookPrice) ids.add(bookPrice);
    if (environment === "production") {
      const live = env.STRIPE_PRICE_BOOK_LIFE?.trim() ?? "";
      const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
      if (
        live.startsWith("price_") &&
        live !== BOOK_SANDBOX_PRICE_ID &&
        (key.startsWith("sk_live_") || key.startsWith("rk_live_"))
      ) {
        ids.add(live);
      }
    }
  }
  if (environment === "production") ids.delete(BOOK_SANDBOX_PRICE_ID);
  return [...ids];
}

export function isShopFileLabel(value: string): boolean {
  const label = value.trim();
  return label.length >= 1 && label.length <= 120;
}

export async function filesForPurchase(
  store: ShopCatalogStore,
  product: ShopProduct,
): Promise<ShopFile[] | null> {
  const files: ShopFile[] = [];
  const seen = new Set<string>();
  const add = (file: ShopFile) => {
    const key = file.key.trim();
    const label = file.label.trim();
    if (!isPrivateFileKey(key) || !isShopFileLabel(label) || seen.has(key)) return;
    seen.add(key);
    files.push({ key, label });
  };
  for (const file of product.file_keys) add(file);
  if (product.type === "bundle") {
    for (const includedId of product.includes) {
      if (!isShopProductId(includedId)) return null;
      const included = await store.getProduct(includedId);
      if (!included) return null;
      for (const file of included.file_keys) add(file);
      if (included.type === "bundle") {
        for (const nestedId of included.includes) {
          if (!isShopProductId(nestedId)) return null;
          const nested = await store.getProduct(nestedId);
          if (!nested) return null;
          for (const file of nested.file_keys) add(file);
        }
      }
    }
  }
  return files.length > 0 ? files : null;
}

export function shopUiBase(env: Env): string | null {
  const base = (env.BOOK_UI_BASE_URL || env.LETTER_VAULT_UI_BASE_URL)?.trim().replace(/\/+$/g, "") ?? "";
  if (!base) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin === base || url.pathname === "/" ? url.origin : null;
  } catch {
    return null;
  }
}

export function readProductIdFromBody(body: unknown): string | null {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const raw = record.product_id ?? record.product;
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  return isShopProductId(id) ? id : null;
}

export function currentEnvironment(env: Env): VaultEnvironment {
  return getVaultEnvironment(env);
}
