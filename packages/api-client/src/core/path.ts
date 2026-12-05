/**
 * Percent-encodes a path segment, keeping `:` and `@`, which RFC 3986 allows in
 * one. deCONZ matches the raw path without decoding it: a uniqueid sent as
 * `00%3A17…` is not found.
 */
export function encodePathSegment(segment: string) {
  return encodeURIComponent(segment).replace(/%3A/gi, ":").replace(/%40/gi, "@");
}
