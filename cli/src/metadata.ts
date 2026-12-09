import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const PROGRAM_METADATA_PKG = "@solana-program/program-metadata@0.11.0";

export interface MetadataOptions {
  cwd: string;
  programId: string;
  keypairPath: string;
  rpcUrl: string;
  idlPath?: string;
  securityPath?: string;
}

function runNpx(args: string[], cwd: string): void {
  const bin = process.platform === "win32" ? "npx.cmd" : "npx";
  execFileSync(bin, ["-y", PROGRAM_METADATA_PKG, ...args], {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

export function uploadProgramMetadata(opts: MetadataOptions): void {
  if (!opts.idlPath && !opts.securityPath) {
    throw new Error("Provide at least one of --idl <file> or --security <file>");
  }

  if (opts.idlPath) {
    const absIdl = resolve(opts.cwd, opts.idlPath);
    if (!existsSync(absIdl)) throw new Error(`IDL file not found: ${absIdl}`);
    console.log(`[lean-svm-verify] Uploading Anchor IDL (${absIdl}) to canonical metadata PDA...`);
    runNpx(
      [
        "write",
        "idl",
        opts.programId,
        absIdl,
        "--format",
        "json",
        "--compression",
        "zlib",
        "--encoding",
        "utf8",
        "-k",
        resolve(opts.cwd, opts.keypairPath),
        "--rpc",
        opts.rpcUrl,
      ],
      opts.cwd
    );
  }

  if (opts.securityPath) {
    const absSec = resolve(opts.cwd, opts.securityPath);
    if (!existsSync(absSec)) throw new Error(`Security metadata file not found: ${absSec}`);
    console.log(`[lean-svm-verify] Uploading security metadata (${absSec}) to canonical metadata PDA...`);
    runNpx(
      [
        "write",
        "security",
        opts.programId,
        absSec,
        "-k",
        resolve(opts.cwd, opts.keypairPath),
        "--rpc",
        opts.rpcUrl,
      ],
      opts.cwd
    );
  }
}
