import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { startSpinner } from "./ui.js";

const PROGRAM_METADATA_PKG = "@solana-program/program-metadata@0.11.0";

export interface MetadataOptions {
  cwd: string;
  programId: string;
  keypairPath: string;
  rpcUrl: string;
  idlPath?: string;
  securityPath?: string;
  silent?: boolean;
}

function runNpx(args: string[], cwd: string, silent: boolean): void {
  const bin = process.platform === "win32" ? "npx.cmd" : "npx";
  execFileSync(bin, ["-y", PROGRAM_METADATA_PKG, ...args], {
    cwd,
    stdio: silent ? ["ignore", "pipe", "pipe"] : "inherit",
    shell: process.platform === "win32",
  });
}

export function uploadProgramMetadata(opts: MetadataOptions): { uploaded: string[] } {
  const silent = Boolean(opts.silent);
  if (!opts.idlPath && !opts.securityPath) {
    throw new Error("Provide at least one of --idl <file> or --security <file>");
  }

  const uploaded: string[] = [];

  if (opts.idlPath) {
    const absIdl = resolve(opts.cwd, opts.idlPath);
    if (!existsSync(absIdl)) throw new Error(`IDL file not found: ${absIdl}`);
    const sp = startSpinner(`Uploading Anchor IDL (${opts.idlPath})`, silent);
    try {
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
        opts.cwd,
        true
      );
      sp.succeed(`Anchor IDL uploaded (${opts.idlPath})`);
      uploaded.push("idl");
    } catch (err) {
      sp.fail("Anchor IDL upload failed");
      throw err;
    }
  }

  if (opts.securityPath) {
    const absSec = resolve(opts.cwd, opts.securityPath);
    if (!existsSync(absSec)) throw new Error(`Security metadata file not found: ${absSec}`);
    const sp = startSpinner(`Uploading security metadata (${opts.securityPath})`, silent);
    try {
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
        opts.cwd,
        true
      );
      sp.succeed(`Security metadata uploaded (${opts.securityPath})`);
      uploaded.push("security");
    } catch (err) {
      sp.fail("Security metadata upload failed");
      throw err;
    }
  }

  return { uploaded };
}
