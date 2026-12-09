#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runBuild } from "./build.js";
import {
  DEFAULT_BUILDER_IMAGE,
  loadVerifyConfig,
  selectProgram,
} from "./config.js";
import { runDoctor } from "./doctor.js";
import { hashElfFile } from "./hash.js";
import { uploadProgramMetadata } from "./metadata.js";
import { verifyOnOtterSec } from "./ottersec.js";
import { deployOrUpgradeProgram, inspectOnChainProgram } from "./solana.js";
import {
  detectDefaultLeanVersion,
  generateStubs,
  renderVerifyConfigToml,
} from "./stubs.js";

function parseArgs(argv: string[]): { cmd: string; positionals: string[]; flags: Record<string, string | boolean> } {
  const cmd = argv[0] || "help";
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a === "-k" || a === "-u" || a === "-h") {
      const map: Record<string, string> = { "-k": "keypair", "-u": "rpc", "-h": "help" };
      const key = map[a];
      if (key === "help") {
        flags.help = true;
      } else if (argv[i + 1]) {
        flags[key] = argv[i + 1];
        i++;
      }
    } else {
      positionals.push(a);
    }
  }
  return { cmd, positionals, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : undefined;
}

function reqFlag(flags: Record<string, string | boolean>, key: string, envKey?: string): string {
  const v = strFlag(flags, key) || (envKey ? process.env[envKey] : undefined);
  if (!v) {
    throw new Error(`Missing required option --${key}${envKey ? ` (or env ${envKey})` : ""}`);
  }
  return v;
}

function detectGitUrl(cwd: string): string | undefined {
  try {
    let url = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (url.startsWith("git@github.com:")) {
      url = "https://github.com/" + url.slice("git@github.com:".length);
    }
    return url.replace(/\.git$/, "");
  } catch {
    return undefined;
  }
}

function detectGitCommit(cwd: string): string | undefined {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

function printHelp(): void {
  console.log(`lean-svm-verify v0.2.0 -- Build, deploy, and verify Lean 4 Solana programs

Usage:
  lean-svm-verify <command> [options]

Commands:
  init       Generate lean-svm-verify.toml (if missing) and Cargo verification stubs
             Options: --module <Mod> --entrypoint <Mod.fn> --output-name <name>
                      --lean-project <dir> --with-security --project-url <url> --contacts <str>
  doctor     Validate config, toolchain pin, lockfile, stubs, git state, and Docker
             Options: --library-name <name>
  build      Build certified sBPF v3 .so and print exact + trimmed SHA-256
             Options: --docker (default) | --local, --library-name <name>, --base-image <img>
  hash       Print exact and solana-verify trimmed SHA-256 for any .so file
             Usage: lean-svm-verify hash <path/to/program.so>
  deploy     First-deploy or upgrade a program over RPC (BPFLoaderUpgradeable)
             Options: -k/--keypair <file> -u/--rpc <url> [--program-id <pubkey>]
                      [--program-keypair <file>] [--so <file>] [--library-name <name>]
                      [--max-data-len <bytes>] [--buffer <pubkey>]
  verify     Update OtterSec PDA and submit remote reproducible verification job
             Options: -k/--keypair <file> -u/--rpc <url> --program-id <pubkey>
                      [--repo <url>] [--commit <sha>] [--library-name <name>]
                      [--base-image <img>] [--no-poll]
  metadata   Upload Anchor IDL and/or security.json to canonical ProgramMetadata PDAs
             Options: -k/--keypair <file> -u/--rpc <url> --program-id <pubkey>
                      [--idl <file>] [--security <file>]
  status     Inspect on-chain ProgramData slot, trimmed SHA-256, and OtterSec status
             Options: -u/--rpc <url> --program-id <pubkey> [--so <file>]
`);
}

async function main(): Promise<void> {
  const cwd = process.cwd();
  const { cmd, positionals, flags } = parseArgs(process.argv.slice(2));

  if (cmd === "help" || cmd === "--help" || cmd === "-h" || flags.help) {
    printHelp();
    return;
  }

  if (cmd === "init") {
    const cfgPath = resolve(cwd, "lean-svm-verify.toml");
    if (!existsSync(cfgPath)) {
      const mod = strFlag(flags, "module");
      const entry = strFlag(flags, "entrypoint");
      const outName = strFlag(flags, "output-name");
      if (!mod || !entry || !outName) {
        throw new Error(
          "lean-svm-verify.toml not found. Create it first or pass --module, --entrypoint, and --output-name."
        );
      }
      const leanProject = strFlag(flags, "lean-project") || ".";
      const leanVersion = strFlag(flags, "lean-version") || detectDefaultLeanVersion(cwd, leanProject);
      const certify = flags["no-certify"] ? false : true;
      writeFileSync(
        cfgPath,
        renderVerifyConfigToml({
          module: mod,
          entrypoint: entry,
          outputName: outName,
          leanProject,
          leanVersion,
          certify,
        }),
        "utf-8"
      );
      console.log("Created lean-svm-verify.toml");
    }

    const cfg = loadVerifyConfig(cwd);
    const written = generateStubs(cwd, cfg, {
      withSecurity: Boolean(flags["with-security"]),
      projectUrl: strFlag(flags, "project-url"),
      contacts: strFlag(flags, "contacts"),
      force: Boolean(flags.force),
    });
    console.log(`Generated: ${written.join(", ")}`);
    console.log("Next: commit the generated stubs and run `lean-svm-verify doctor`.");
    return;
  }

  if (cmd === "doctor") {
    const { checks, ok } = runDoctor(cwd, strFlag(flags, "library-name"));
    for (const c of checks) {
      const tag = c.status === "pass" ? "[PASS]" : c.status === "warn" ? "[WARN]" : "[FAIL]";
      console.log(`${tag} ${c.name}: ${c.detail}`);
    }
    if (!ok) process.exit(1);
    return;
  }

  if (cmd === "hash") {
    const soPath = positionals[0] || strFlag(flags, "so");
    if (!soPath) throw new Error("Usage: lean-svm-verify hash <path/to/program.so>");
    const h = hashElfFile(resolve(cwd, soPath));
    console.log(`File:        ${soPath}`);
    console.log(`Size:        ${h.size} bytes (trimmed: ${h.trimmedSize} bytes)`);
    console.log(`Exact SHA:   ${h.exactSha256}`);
    console.log(`Trimmed SHA: ${h.trimmedSha256}`);
    return;
  }

  if (cmd === "build") {
    const cfg = loadVerifyConfig(cwd);
    const target = selectProgram(cfg, strFlag(flags, "library-name"));
    const mode: "local" | "docker" = flags.local ? "local" : "docker";
    const res = runBuild({
      cwd,
      target,
      mode,
      baseImage: strFlag(flags, "base-image"),
    });
    console.log(`Built:       ${res.soPath}`);
    console.log(`Size:        ${res.hashes.size} bytes`);
    console.log(`Exact SHA:   ${res.hashes.exactSha256}`);
    console.log(`Trimmed SHA: ${res.hashes.trimmedSha256}`);
    return;
  }

  if (cmd === "deploy") {
    const rpcUrl = reqFlag(flags, "rpc", "SOLANA_RPC_URL");
    const keypairPath = reqFlag(flags, "keypair", "SOLANA_KEYPAIR");
    let soPath = strFlag(flags, "so");
    let programId = strFlag(flags, "program-id");

    if (!soPath) {
      const cfg = loadVerifyConfig(cwd);
      const target = selectProgram(cfg, strFlag(flags, "library-name"));
      soPath = resolve(cwd, "target", "deploy", `${target.outputName}.so`);
      if (!programId && target.programId) programId = target.programId;
    } else {
      soPath = resolve(cwd, soPath);
    }

    const summary = await deployOrUpgradeProgram({
      rpcUrl,
      keypairPath: resolve(cwd, keypairPath),
      soPath,
      programId,
      programKeypairPath: strFlag(flags, "program-keypair")
        ? resolve(cwd, strFlag(flags, "program-keypair")!)
        : undefined,
      maxDataLen: strFlag(flags, "max-data-len") ? Number(strFlag(flags, "max-data-len")) : undefined,
      reuseBuffer: strFlag(flags, "buffer"),
    });

    console.log("\n=== DEPLOY SUMMARY ===");
    console.log(`Program ID:          ${summary.programId}`);
    console.log(`Deployed Slot:       ${summary.deployedSlot.toString()}`);
    console.log(`Exact SHA Match:     ${summary.exactMatch} (${summary.onChainExactSha256})`);
    console.log(`Trimmed SHA Match:   ${summary.trimmedMatch} (${summary.onChainTrimmedSha256})`);
    console.log(`Solscan:             https://solscan.io/account/${summary.programId}`);
    if (!summary.exactMatch || !summary.trimmedMatch) {
      throw new Error("On-chain ELF hash mismatch after deploy");
    }
    return;
  }

  if (cmd === "verify") {
    const rpcUrl = reqFlag(flags, "rpc", "SOLANA_RPC_URL");
    const keypairPath = reqFlag(flags, "keypair", "SOLANA_KEYPAIR");
    const cfg = loadVerifyConfig(cwd);
    const target = selectProgram(cfg, strFlag(flags, "library-name"));
    const programId = strFlag(flags, "program-id") || target.programId;
    if (!programId) throw new Error("Missing --program-id (or program_id in lean-svm-verify.toml)");

    const gitUrl = strFlag(flags, "repo") || detectGitUrl(cwd);
    if (!gitUrl) throw new Error("Could not detect git remote URL. Pass --repo https://github.com/org/repo");

    const commit = strFlag(flags, "commit") || detectGitCommit(cwd);
    if (!commit) throw new Error("Could not detect git HEAD commit. Pass --commit <sha>");

    const baseImage = strFlag(flags, "base-image") || target.baseImage || DEFAULT_BUILDER_IMAGE;
    const res = await verifyOnOtterSec({
      rpcUrl,
      keypairPath: resolve(cwd, keypairPath),
      programId,
      gitUrl,
      commit,
      libraryName: target.outputName,
      baseImage,
      noPoll: Boolean(flags["no-poll"]),
    });

    if (res.isVerified) {
      console.log("\nVERIFIED ON OTTERSEC");
      console.log(`Hash:    ${res.onChainHash}`);
      console.log(`Status:  https://verify.osec.io/status/${programId}`);
      console.log(`Solscan: https://solscan.io/account/${programId}`);
    }
    return;
  }

  if (cmd === "metadata") {
    const rpcUrl = reqFlag(flags, "rpc", "SOLANA_RPC_URL");
    const keypairPath = reqFlag(flags, "keypair", "SOLANA_KEYPAIR");
    const programId = reqFlag(flags, "program-id");
    uploadProgramMetadata({
      cwd,
      programId,
      keypairPath,
      rpcUrl,
      idlPath: strFlag(flags, "idl"),
      securityPath: strFlag(flags, "security"),
    });
    return;
  }

  if (cmd === "status") {
    const rpcUrl = reqFlag(flags, "rpc", "SOLANA_RPC_URL");
    const programId = reqFlag(flags, "program-id");
    const soFlag = strFlag(flags, "so");
    const localHashes = soFlag ? hashElfFile(resolve(cwd, soFlag)) : undefined;
    const info = await inspectOnChainProgram(rpcUrl, programId, localHashes?.size);
    console.log(`Program ID:       ${info.programId}`);
    console.log(`ProgramData PDA:  ${info.programDataPda}`);
    console.log(`Deployed Slot:    ${info.deployedSlot.toString()}`);
    console.log(`On-Chain Trimmed: ${info.trimmedSha256}`);
    if (localHashes) {
      console.log(`Local Trimmed:    ${localHashes.trimmedSha256} (${info.trimmedSha256 === localHashes.trimmedSha256 ? "MATCH" : "MISMATCH"})`);
    }
    try {
      const r = await fetch(`https://verify.osec.io/status/${programId}`);
      if (r.ok) {
        const s = (await r.json()) as any;
        console.log(`OtterSec:         is_verified=${s.is_verified} commit=${s.commit || "-"} hash=${s.executable_hash || "-"}`);
      }
    } catch {
      console.log("OtterSec:         unavailable");
    }
    return;
  }

  throw new Error(`Unknown command '${cmd}'. Run 'lean-svm-verify --help' for usage.`);
}

main().catch((err: any) => {
  console.error(`[lean-svm-verify] Error: ${err?.message || err}`);
  process.exit(1);
});
