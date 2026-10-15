/** Generic access recovery responses — prevent email / purchase enumeration. */

export const ACCESS_RECOVERY_REQUEST_OK = {
  status: "ok",
  message:
    "If we found a Letter Vault purchase for this email, we've sent recovery instructions.",
} as const;

export function accessRecoveryRequestResponse(): Response {
  return Response.json(ACCESS_RECOVERY_REQUEST_OK, {
    status: 200,
    headers: { "Cache-Control": "no-store" },
  });
}

export function accessRecoveryDeniedResponse(): Response {
  return Response.json(
    {
      status: "error",
      message: "Invalid or expired recovery link.",
    },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );
}
