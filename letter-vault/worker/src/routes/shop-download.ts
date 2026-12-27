import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { jsonResponse } from "../lib/access-response";
import { bookDownloadSecret, verifyShopDownloadToken } from "../lib/book-download-token";
import { shopDownloadFilename } from "../lib/shop-purchase";

export type ShopFileReader = (fileKey: string) => Promise<Uint8Array | null>;

export async function readBoundShopFile(env: Env, fileKey: string): Promise<Uint8Array | null> {
  const object = await env.BOOK_PDF?.get(fileKey);
  if (!object) return null;
  return new Uint8Array(await object.arrayBuffer());
}

function contentTypeFor(fileKey: string): string {
  const lower = fileKey.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".zip")) return "application/zip";
  return "application/octet-stream";
}

/**
 * GET /v1/shop/download?token=
 * The signed token names one private R2 object. The file is not a public URL.
 */
export async function handleShopDownload(
  request: Request,
  env: Env,
  deps?: { readFile?: ShopFileReader; now?: number },
): Promise<Response> {
  const secret = bookDownloadSecret(env);
  if (!secret) {
    return jsonResponse({ error: "book_download_not_configured" }, 503);
  }
  const token = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  if (!token) {
    return jsonResponse({ error: "shop_download_invalid" }, 400);
  }
  const liveSales = getVaultEnvironment(env) === "production";
  const claims = await verifyShopDownloadToken(
    secret,
    token,
    deps?.now ?? Math.floor(Date.now() / 1000),
    liveSales ? "live" : "test",
  );
  if (!claims) {
    return jsonResponse({ error: "shop_download_invalid" }, 403);
  }

  const readFile = deps?.readFile ?? ((fileKey: string) => readBoundShopFile(env, fileKey));
  const file = await readFile(claims.fileKey);
  if (!file || file.byteLength < 1) {
    return jsonResponse({ error: "shop_file_unavailable" }, 503);
  }

  const filename = shopDownloadFilename(claims.fileKey);
  return new Response(file, {
    status: 200,
    headers: {
      "Content-Type": contentTypeFor(claims.fileKey),
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
