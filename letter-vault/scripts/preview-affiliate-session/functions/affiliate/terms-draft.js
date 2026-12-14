import { DRAFT_SOURCE } from "./draft-source.mjs";
import { PREVIEW_HOST, renderDraftPage } from "./terms-draft-render.mjs";

export function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname !== PREVIEW_HOST || context.request.method !== "GET") {
    return new Response("Not found", {
      status: 404,
      headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" },
    });
  }
  const lang = url.searchParams.get("lang") === "en" ? "en" : "hr";
  return new Response(renderDraftPage(DRAFT_SOURCE, lang), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}
