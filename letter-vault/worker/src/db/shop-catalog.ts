import { createClient } from "@supabase/supabase-js";
import type { Env } from "../env";
import { hasSupabaseConfig } from "../env";
import {
  isPrivateFileKey,
  isShopFileLabel,
  type ShopCatalogStore,
  type ShopFile,
  type ShopOrder,
  type ShopOrderStatus,
  type ShopProduct,
  type ShopProductType,
} from "../lib/shop-catalog";

function client(env: Env) {
  if (!hasSupabaseConfig(env)) throw new Error("supabase_not_configured");
  return createClient(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

function asFiles(value: unknown): ShopFile[] {
  if (!Array.isArray(value)) return [];
  const files: ShopFile[] = [];
  for (const item of value) {
    if (item == null || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const key = typeof record.key === "string" ? record.key.trim() : "";
    const label = typeof record.label === "string" ? record.label.trim() : "";
    if (!isPrivateFileKey(key) || !isShopFileLabel(label)) continue;
    files.push({ key, label });
  }
  return files;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asProduct(row: Record<string, unknown> | null): ShopProduct | null {
  if (!row || typeof row.id !== "string" || typeof row.name !== "string") return null;
  if (row.type !== "single" && row.type !== "bundle") return null;
  return {
    id: row.id,
    name: row.name,
    short_description: typeof row.short_description === "string" ? row.short_description : null,
    price_eur: asNumber(row.price_eur),
    stripe_price_id: typeof row.stripe_price_id === "string" ? row.stripe_price_id : null,
    type: row.type as ShopProductType,
    file_keys: asFiles(row.file_keys),
    includes: asStringArray(row.includes),
    active: row.active === true,
    sort_order: typeof row.sort_order === "number" ? row.sort_order : 0,
    email_note: typeof row.email_note === "string" ? row.email_note : null,
    email_subject: typeof row.email_subject === "string" ? row.email_subject : null,
  };
}

function asOrder(row: Record<string, unknown> | null): ShopOrder | null {
  if (!row || typeof row.id !== "string" || typeof row.product_id !== "string") return null;
  if (typeof row.customer_email !== "string" || typeof row.stripe_session_id !== "string") return null;
  if (row.status !== "paid" && row.status !== "fulfilled") return null;
  const amount = asNumber(row.amount_eur);
  if (amount == null) return null;
  if (typeof row.consent_text !== "string" || typeof row.consent_at !== "string") return null;
  return {
    id: row.id,
    product_id: row.product_id,
    customer_email: row.customer_email,
    stripe_session_id: row.stripe_session_id,
    amount_eur: amount,
    status: row.status as ShopOrderStatus,
    consent_given: row.consent_given === true,
    consent_text: row.consent_text,
    consent_at: row.consent_at,
  };
}

const ORDER_COLUMNS =
  "id, product_id, customer_email, stripe_session_id, amount_eur, status, consent_given, consent_text, consent_at";

const PRODUCT_COLUMNS =
  "id, name, short_description, price_eur, stripe_price_id, type, file_keys, includes, active, sort_order, email_note, email_subject";

export function createSupabaseShopCatalogStore(env: Env): ShopCatalogStore {
  const supabase = client(env);
  return {
    async listActiveProducts() {
      const { data, error } = await supabase
        .from("products")
        .select(PRODUCT_COLUMNS)
        .eq("active", true)
        .order("sort_order", { ascending: true })
        .order("id", { ascending: true });
      if (error) throw new Error("shop_catalog_unavailable");
      return (data ?? [])
        .map((row) => asProduct(row as Record<string, unknown>))
        .filter((row): row is ShopProduct => row != null);
    },
    async getProduct(id: string) {
      const { data, error } = await supabase
        .from("products")
        .select(PRODUCT_COLUMNS)
        .eq("id", id)
        .maybeSingle();
      if (error) throw new Error("shop_catalog_unavailable");
      return asProduct((data as Record<string, unknown> | null) ?? null);
    },
    async getOrderBySession(sessionId: string) {
      const { data, error } = await supabase
        .from("orders")
        .select(ORDER_COLUMNS)
        .eq("stripe_session_id", sessionId)
        .maybeSingle();
      if (error) throw new Error("shop_catalog_unavailable");
      return asOrder((data as Record<string, unknown> | null) ?? null);
    },
    async insertPaidOrder(order) {
      const existing = await this.getOrderBySession(order.stripe_session_id);
      if (existing) return existing;
      const { data, error } = await supabase
        .from("orders")
        .insert({
          product_id: order.product_id,
          customer_email: order.customer_email,
          stripe_session_id: order.stripe_session_id,
          amount_eur: order.amount_eur,
          status: "paid",
          consent_given: order.consent_given,
          consent_text: order.consent_text,
          consent_at: order.consent_at,
        })
        .select(ORDER_COLUMNS)
        .maybeSingle();
      if (error) {
        const raced = await this.getOrderBySession(order.stripe_session_id);
        if (raced) return raced;
        throw new Error("shop_order_unrecorded");
      }
      const saved = asOrder((data as Record<string, unknown> | null) ?? null);
      if (!saved) throw new Error("shop_order_unrecorded");
      return saved;
    },
    async markOrderFulfilled(sessionId: string) {
      const { error } = await supabase
        .from("orders")
        .update({ status: "fulfilled" })
        .eq("stripe_session_id", sessionId)
        .eq("status", "paid");
      if (error) throw new Error("shop_order_unrecorded");
    },
  };
}
