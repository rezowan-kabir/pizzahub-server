import multer from "multer";
import { ApiError } from "../utils/apiResponse.js";
import { MAX_IMAGE_BYTES } from "../config/env.js";

// ---------------------------------------------------------------------------
// Image upload middleware (multipart/form-data).
//
//   POST /api/v1/menu/:id/images   field: "image" (alias: "file")
//
// Files are kept in MEMORY (memoryStorage) — the whole payload is at most
// MAX_IMAGE_BYTES and is forwarded straight to ImgBB, so nothing is ever
// written to disk and there is no temp-file cleanup to get wrong.
//
// Validation happens in two layers:
//   1. here  → MIME allow-list + size ceiling (multer fileFilter/limits),
//   2. controller → magic-byte sniffing, so a spoofed Content-Type cannot
//      smuggle a non-image payload through.
// ---------------------------------------------------------------------------

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

const ALLOWED_MIME_SET = new Set(ALLOWED_IMAGE_MIME_TYPES);

const storage = multer.memoryStorage();

const multerUpload = multer({
  storage,
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: 1,
    fields: 5,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME_SET.has(file.mimetype)) {
      cb(
        new ApiError(
          400,
          `Unsupported image type "${file.mimetype}". Allowed: ${ALLOWED_IMAGE_MIME_TYPES.join(", ")}.`,
          { image: [`image must be one of: ${ALLOWED_IMAGE_MIME_TYPES.join(", ")}.`] }
        )
      );
      return;
    }
    cb(null, true);
  },
});

// Accepts either field name so clients can post `image` or `file`.
const fields = [{ name: "image", maxCount: 1 }, { name: "file", maxCount: 1 }];

/**
 * Express middleware: parses the multipart body, then normalises multer's
 * own errors into the API envelope (400 instead of a bare 500).
 */
export function uploadMenuImage(req, res, next) {
  multerUpload.fields(fields)(req, res, (err) => {
    if (!err) return next();
    if (err instanceof ApiError) return next(err);
    if (err.name === "MulterError") {
      const message =
        err.code === "LIMIT_FILE_SIZE"
          ? `Image must be ${Math.round(MAX_IMAGE_BYTES / (1024 * 1024))} MB or smaller.`
          : err.code === "LIMIT_UNEXPECTED_FILE"
            ? 'Send exactly one image in the "image" field.'
            : "Invalid image upload.";
      return next(new ApiError(400, message, { image: [message] }));
    }
    next(err);
  });
}

/** Pull the single uploaded file out of multer's `files` map. */
export function firstUploadedFile(req) {
  const files = req.files;
  if (!files) return null;
  const fromImage = files.image?.[0];
  const fromFile = files.file?.[0];
  return fromImage ?? fromFile ?? null;
}

/**
 * Identify the real content type from the file's leading bytes.
 * Returns the MIME type or null when the bytes are not a known image format.
 */
export function sniffImageMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return "image/png";
  }
  // GIF: "GIF87a" / "GIF89a"
  if (buffer.toString("ascii", 0, 3) === "GIF") return "image/gif";
  // WEBP: "RIFF" .... "WEBP"
  if (
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}
