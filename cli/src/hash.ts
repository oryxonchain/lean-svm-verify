import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export interface ElfHeaderInfo {
  elfClass: string;
  endianness: string;
  machine: number;
  machineName: string;
  flags: number;
  sbpfVersion: string;
}

export interface ElfHashes {
  size: number;
  trimmedSize: number;
  exactSha256: string;
  trimmedSha256: string;
  header: ElfHeaderInfo;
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

export function inspectElfHeader(bytes: Buffer | Uint8Array): ElfHeaderInfo {
  if (!isValidElf(bytes)) {
    throw new Error(`Invalid ELF binary: missing 0x7F 'E' 'L' 'F' magic (length=${bytes.length})`);
  }
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const elfClass = buf[4] === 2 ? "ELF64" : buf[4] === 1 ? "ELF32" : `class(${buf[4]})`;
  const endianness = buf[5] === 1 ? "LE" : buf[5] === 2 ? "BE" : `data(${buf[5]})`;
  const machine = buf.readUInt16LE(18);
  const machineName =
    machine === 0x107
      ? "Solana sBPF (0x107)"
      : machine === 0xf7
      ? "eBPF (0xF7)"
      : `0x${machine.toString(16)}`;
  const flags = buf.readUInt32LE(48);
  const sbpfVersion =
    flags === 3
      ? "sBPF v3"
      : flags === 2
      ? "sBPF v2"
      : flags === 1
      ? "sBPF v1"
      : flags === 0
      ? "sBPF v0"
      : `flags=0x${flags.toString(16)}`;
  return { elfClass, endianness, machine, machineName, flags, sbpfVersion };
}

/**
 * Computes exact SHA-256 and `solana-verify` trimmed SHA-256 (trailing 0x00 bytes stripped).
 * Matches `solana-verify get-executable-hash` and OtterSec `executable_hash`.
 */
export function computeElfHashes(bytes: Buffer | Uint8Array): ElfHashes {
  const header = inspectElfHeader(bytes);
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
    header,
  };
}

export function hashElfFile(path: string): ElfHashes {
  return computeElfHashes(readFileSync(path));
}
