import { ApiError } from "../utils/apiResponse.js";
import { IMGBB_API_KEY, IMGBB_UPLOAD_URL } from "../config/env.js";

// ---------------------------------------------------------------------------
// ImgBB upload client.
//
//   uploadToImgBB({ buffer, filename, mimeType }) → { url, displayUrl, deleteUrl }
//
// The API key is read from the environment at call time and is only ever
// placed on the outbound request — it is never logged, never echoed back in
// an error body, and never reaches the frontend.
//
// Uses the global fetch/FormData/Blob available in Node 18+ (no extra
// dependency) so the bytes go out as multipart/form-data exactly like the
// ImgBB documentation specifies.
// ---------------------------------------------------------------------------

const UPLOAD_TIMEOUT_MS = 20000;

/** True when a key has been configured — gates the endpoint with a 503. */
export function isImgbbConfigured() {
  return Boolean(IMGBB_API_KEY);
}

/**
 * Send one image buffer to ImgBB and return its public URL.
 * Throws ApiError(503) when unconfigured and ApiError(502) when ImgBB
 * rejects or cannot be reached.
 */
export async function uploadToImgBB({ buffer, filename, mimeType }) {
  if (!isImgbbConfigured()) {
    throw new ApiError(
      503,
      "Image upload is not configured on this server. Set IMGBB_API_KEY in the server .env."
    );
  }

  const form = new FormData();
  form.append("image", new Blob([buffer], { type: mimeType }), filename);

  // The key travels as the documented query parameter. Never log this URL.
  const endpoint = `${IMGBB_UPLOAD_URL}?key=${encodeURIComponent(IMGBB_API_KEY)}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(502, "Image host is unreachable. Please try again.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError(502, "Image host returned an unexpected response.");
  }

  // ImgBB reports application-level failures with success:false (bad key,
  // rate limit, content policy) — surface a safe, generic message only.
  if (!response.ok || !payload?.success || !payload?.data?.url) {
    throw new ApiError(502, "Image host rejected the upload. Please try again.");
  }

  return {
    url: payload.data.url,
    displayUrl: payload.data.display_url ?? payload.data.url,
    deleteUrl: payload.data.delete_url ?? null,
    width: payload.data.width ?? null,
    height: payload.data.height ?? null,
    size: payload.data.size ?? null,
  };
}
