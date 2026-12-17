import { handleAffiliateLogout } from "../../_shared/affiliate-proxy.mjs";

export function onRequest(context) {
  return handleAffiliateLogout(context.request);
}
