import type { Env } from "../env";
import { jsonResponse } from "../lib/access-response";
import { publicShopProduct, type ShopCatalogStore } from "../lib/shop-catalog";
import { shopStoreFromEnv } from "./shop-checkout";

/** GET /v1/shop/products — active catalog rows only. No Stripe ids or file keys. */
export async function handleShopProducts(
  env: Env,
  deps?: { shopStore?: ShopCatalogStore },
): Promise<Response> {
  const store = shopStoreFromEnv(env, deps?.shopStore);
  if (!store) {
    return jsonResponse({ error: "shop_catalog_unavailable" }, 503);
  }
  try {
    const products = (await store.listActiveProducts())
      .map(publicShopProduct)
      .filter((product) => product != null);
    return jsonResponse({ products }, 200);
  } catch {
    return jsonResponse({ error: "shop_catalog_unavailable" }, 503);
  }
}
