import type { Env } from "../env";
import { getVaultEnvironment } from "../env";
import { jsonResponse } from "../lib/access-response";
import { bookDownloadSecret, verifyBookDownloadToken } from "../lib/book-download-token";
import { BOOK_PDF_FILENAME, BOOK_PDF_OBJECT_KEY } from "../lib/book-product";

export type BookPdfReader = () => Promise<Uint8Array | null>;

export async function readBoundBookPdf(env: Env): Promise<Uint8Array | null> {
  const object = await env.BOOK_PDF?.get(BOOK_PDF_OBJECT_KEY);
  if (!object) return null;
  return new Uint8Array(await object.arrayBuffer());
}

/**
 * GET /v1/shop/book/download?token=
 * The token is the protection. The PDF is not a public URL.
 */
export async function handleBookDownload(
  request: Request,
  env: Env,
  deps?: { readPdf?: BookPdfReader; now?: number },
): Promise<Response> {
  const liveSales = getVaultEnvironment(env) === "production";
  const token = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  if (liveSales && env.BOOK_SALES_ENABLED !== "true" && !token) {
    return jsonResponse({ error: "not_found" }, 404);
  }
  const secret = bookDownloadSecret(env);
  if (!secret) {
    return jsonResponse({ error: "book_download_not_configured" }, 503);
  }
  if (!token) {
    return jsonResponse({ error: "book_download_invalid" }, 400);
  }
  const claims = await verifyBookDownloadToken(
    secret,
    token,
    deps?.now ?? Math.floor(Date.now() / 1000),
    liveSales ? "live" : "test",
  );
  if (!claims) {
    return jsonResponse({ error: "book_download_invalid" }, 403);
  }

  const readPdf = deps?.readPdf ?? (() => readBoundBookPdf(env));
  const pdf = await readPdf();
  if (!pdf || pdf.byteLength < 1) {
    return jsonResponse({ error: "book_file_unavailable" }, 503);
  }

  return new Response(pdf, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${BOOK_PDF_FILENAME}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
