import { handleAffiliateProxy } from "../../../_shared/affiliate-proxy.mjs";

export function onRequest(context) {
  return handleAffiliateProxy(context.request);
}
