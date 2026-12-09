import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export interface ElfHashes {
  size: number;
  trimmedSize: number;
  exactSha256: string;
  trimmedSha256: string;
}

export function isValidElf(bytes: Buffer | Uint8Array): boolean {
  return (
    bytes.length >= 64 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  );
}

/**
 * Computes exact SHA-256 and `solana-verify` trimmed SHA-256 (trailing 0x00 bytes stripped).
 * Matches `solana-verify get-executable-hash` and OtterSec `executable_hash`.
 */
export function computeElfHashes(bytes: Buffer | Uint8Array): ElfHashes {
  if (!isValidElf(bytes)) {
    throw new Error(`Invalid ELF binary: missing 0x7F 'E' 'L' 'F' magic (length=${bytes.length})`);
  }
  const exactSha256 = createHash("sha256").update(bytes).digest("hex");
  let trimmedSize = bytes.length;
  while (trimmedSize > 0 && bytes[trimmedSize - 1] === 0) {
    trimmedSize--;
  }
  const trimmedSha256 = createHash("sha256")
    .update(bytes.subarray(0, trimmedSize))
    .digest("hex");

  return {
    size: bytes.length,
    trimmedSize,
    exactSha256,
    trimmedSha256,
  };
}

export function hashElfFile(path: string): ElfHashes {
  return computeElfHashes(readFileSync(path));
}
