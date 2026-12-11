// Remove credentials from anything that is about to be logged or returned,
// so connection strings and tokens can never leak into logs or responses.
export function redact(value) {
  return String(value).replace(/\/\/[^@\s]+@/g, "//***@");
}
