/**
 * DDF bundles for the fake plugin: the RIFF layout `rest_ddf.cpp` reads
 * (`RIFF` › `DDFB` › `DESC`), and the bundle hash it computes, without
 * depending on `ddf-bundler`.
 */
import { createHash } from "node:crypto";

function chunk(tag: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(8 + data.length));
  out.set(new TextEncoder().encode(tag), 0);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

/** A minimal bundle whose `DESC` chunk holds `desc`. */
export function ddfBundle(desc: Record<string, unknown>): Blob {
  const json = new TextEncoder().encode(
    JSON.stringify({ uuid: "00000000-0000-4000-8000-000000000000", ...desc }),
  );
  const ddfb = chunk("DDFB", chunk("DESC", json));
  return new Blob([chunk("RIFF", ddfb)]);
}

/**
 * The bundle hash of `IsValidDDFBundle`: SHA-256 over the `DDFB` chunk, header
 * included. `undefined` when the bytes are not a bundle.
 */
export function bundleHash(bytes: Uint8Array): string | undefined {
  const text = (offset: number) => new TextDecoder().decode(bytes.subarray(offset, offset + 4));
  if (bytes.length < 24 || text(0) !== "RIFF" || text(8) !== "DDFB") return undefined;
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true);
  if (16 + size > bytes.length || text(16) !== "DESC") return undefined;
  return createHash("sha256")
    .update(bytes.subarray(8, 16 + size))
    .digest("hex");
}
