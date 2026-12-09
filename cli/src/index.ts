#!/usr/bin/env node
// Suppress upstream @solana/web3.js -> tr46 punycode DEP0040 noise on Node 22+
const origEmitWarning = process.emitWarning.bind(process);
(process as any).emitWarning = (warning: any, ...args: any[]) => {
  const code = typeof args[1] === "string" ? args[1] : warning?.code;
  if (code === "DEP0040") return;
  return (origEmitWarning as any)(warning, ...args);
};

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { runBuild } from "./build.js";
import {
  DEFAULT_BUILDER_IMAGE,
  loadVerifyConfig,
  selectProgram,
} from "./config.js";
import { runDoctor } from "./doctor.js";
import { hashElfFile } from "./hash.js";
import { uploadProgramMetadata } from "./metadata.js";
import {
  detectDefaultLeanVersion,
  generateStubs,
  renderVerifyConfigToml,
} from "./stubs.js";
import {
  CLI_VERSION,
  banner,
  c,
  formatBytes,
  formatDuration,
  isInteractive,
  kvCard,
  printError,
  promptConfirm,
  promptText,
  railEnd,
  railLine,
  section,
  startSpinner,
  statusLine,
} from "./ui.js";

function parseArgs(argv: string[]): { cmd: string; positionals: string[]; flags: Record<string, string | boolean> } {
  const cmd = argv[0] || "help";
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const boolFlags = new Set([
    "help",
    "version",
    "json",
    "local",
    "docker",
    "no-certify",
    "with-security",
    "force",
    "no-poll",
    "yes",
  ]);
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (!boolFlags.has(key) && next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (a === "-k" || a === "-u" || a === "-h" || a === "-v") {
      const map: Record<string, string> = { "-k": "keypair", "-u": "rpc", "-h": "help", "-v": "version" };
      const key = map[a];
      if (key === "help" || key === "version") {
        flags[key] = true;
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

function guessLeanModule(cwd: string): string {
  try {
    const leanFiles = readdirSync(cwd).filter((f) => f.endsWith(".lean") && f !== "lakefile.lean");
    if (leanFiles.length > 0) return leanFiles[0].replace(/\.lean$/, "");
  } catch {}
  return "Main";
}

function printHelp(): void {
  banner("Lean 4 -> certified sBPF v3 -> Solana mainnet");
  section("Usage");
  railLine(`${c.cyan("lean-svm-verify")} ${c.bold("<command>")} ${c.dim("[options]")}`);
  console.log(c.dim("│"));
  section("Commands");
  kvCard([
    [c.cyan("init"), "Generate lean-svm-verify.toml and Cargo verification stubs (interactive in TTY)"],
    [c.cyan("doctor"), "Validate config, Lean toolchain, 40-char pin, lockfile, stubs, git, and Docker"],
    [c.cyan("build"), "Compile certified sBPF v3 .so (--docker default | --local) and print hashes"],
    [c.cyan("hash <file>"), "Inspect ELF64/sBPF header and compute exact + solana-verify trimmed SHA-256"],
    [c.cyan("deploy"), "First-deploy or upgrade directly over Solana RPC (BPFLoaderUpgradeable)"],
    [c.cyan("verify"), "Update OtterSec PDA and run remote reproducible build verification"],
    [c.cyan("metadata"), "Upload Anchor v0.30 IDL and/or security.json to canonical ProgramMetadata PDAs"],
    [c.cyan("status"), "Inspect on-chain ProgramData slot, trimmed SHA-256, and OtterSec status"],
  ]);
  console.log(c.dim("│"));
  section("Global Options");
  kvCard([
    [c.dim("--json"), "Emit machine-readable JSON output (zero ANSI noise)"],
    [c.dim("-v, --version"), "Print CLI version"],
    [c.dim("-h, --help"), "Show this reference"],
    [c.dim("ENV"), "SOLANA_RPC_URL (for -u/--rpc), SOLANA_KEYPAIR (for -k/--keypair), NO_COLOR=1"],
  ]);
  railEnd(`Docs: ${c.cyan("https://github.com/oryxonchain/lean-svm-verify")}`);
}

async function main(): Promise<void> {
  const cwd = process.cwd();
  const { cmd, positionals, flags } = parseArgs(process.argv.slice(2));
  const jsonMode = Boolean(flags.json);

  if (cmd === "--version" || cmd === "-v" || flags.version) {
    if (jsonMode) console.log(JSON.stringify({ name: "lean-svm-verify", version: CLI_VERSION }));
    else console.log(CLI_VERSION);
    return;
  }

  if (cmd === "help" || cmd === "--help" || cmd === "-h" || flags.help) {
    printHelp();
    return;
  }

  if (cmd === "init") {
    const cfgPath = resolve(cwd, "lean-svm-verify.toml");
    let createdConfig = false;
    let withSecurity = Boolean(flags["with-security"]);
    let projectUrl = strFlag(flags, "project-url");
    let contacts = strFlag(flags, "contacts");

    if (!jsonMode) banner("Initialize Verification Workspace");

    if (!existsSync(cfgPath)) {
      let mod = strFlag(flags, "module");
      let entry = strFlag(flags, "entrypoint");
      let outName = strFlag(flags, "output-name");
      let leanProject = strFlag(flags, "lean-project") || ".";
      let leanVersion = strFlag(flags, "lean-version") || detectDefaultLeanVersion(cwd, leanProject);
      let certify = flags["no-certify"] ? false : true;

      if ((!mod || !entry || !outName) && isInteractive() && !flags.yes && !jsonMode) {
        section("Project Configuration");
        const guessedMod = guessLeanModule(cwd);
        const guessedName = basename(cwd).toLowerCase().replace(/[^a-z0-9_]/g, "_") || "lean_program";
        mod = mod || (await promptText("Lean module name", guessedMod));
        entry = entry || (await promptText("Entrypoint symbol", `${mod}.entrypoint`));
        outName = outName || (await promptText("Output binary name (.so)", guessedName));
        leanProject = await promptText("Lean project directory", leanProject);
        leanVersion = detectDefaultLeanVersion(cwd, leanProject);
        certify = await promptConfirm("Enable lean-svm --certify?", true);
        if (!withSecurity) {
          withSecurity = await promptConfirm("Generate starter security.json?", true);
        }
        if (withSecurity && !projectUrl) {
          projectUrl = await promptText("Repository URL", detectGitUrl(cwd) || "https://github.com/your-org/your-repo");
        }
      }

      if (!mod || !entry || !outName) {
        throw new Error(
          "lean-svm-verify.toml not found. Pass --module, --entrypoint, and --output-name (or run interactively in a TTY)."
        );
      }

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
      createdConfig = true;
    }

    const cfg = loadVerifyConfig(cwd);
    const written = generateStubs(cwd, cfg, {
      withSecurity,
      projectUrl,
      contacts,
      force: Boolean(flags.force),
    });
    if (createdConfig) written.unshift("lean-svm-verify.toml");

    if (jsonMode) {
      console.log(JSON.stringify({ ok: true, files: written, programs: cfg.programs }, null, 2));
      return;
    }

    section("Generated Files");
    for (const f of written) {
      railLine(`${c.green("+")} ${f}`);
    }
    railEnd(`Ready. Next: run ${c.cyan("lean-svm-verify doctor")}`);
    return;
  }

  if (cmd === "doctor") {
    const { checks, ok } = runDoctor(cwd, strFlag(flags, "library-name"));
    const passed = checks.filter((x) => x.status === "pass").length;
    const warned = checks.filter((x) => x.status === "warn").length;
    const failed = checks.filter((x) => x.status === "fail").length;

    if (jsonMode) {
      console.log(JSON.stringify({ ok, summary: { passed, warned, failed }, checks }, null, 2));
      if (!ok) process.exit(1);
      return;
    }

    banner("Reproducibility Diagnostics");
    section("Pre-Flight Checks");
    for (const item of checks) {
      statusLine(item.status, item.name, item.detail, item.hint);
    }
    const badge = ok ? c.bgGreen("READY") : c.bgRed("ACTION REQUIRED");
    railEnd(
      `${badge}  ${c.green(`${passed} passed`)} · ${c.amber(`${warned} warnings`)} · ${
        failed > 0 ? c.red(`${failed} failed`) : c.dim("0 failed")
      }`
    );
    if (!ok) process.exit(1);
    return;
  }

  if (cmd === "hash") {
    const soPath = positionals[0] || strFlag(flags, "so");
    if (!soPath) throw new Error("Usage: lean-svm-verify hash <path/to/program.so>");
    const absPath = resolve(cwd, soPath);
    const h = hashElfFile(absPath);

    if (jsonMode) {
      console.log(JSON.stringify({ file: absPath, ...h }, null, 2));
      return;
    }

    banner("ELF Binary Inspector");
    section(basename(absPath));
    kvCard([
      ["Path", absPath],
      ["Format", `${h.header.elfClass} ${h.header.endianness} · ${h.header.machineName} · ${c.green(h.header.sbpfVersion)}`],
      ["Size", `${formatBytes(h.size)} ${c.dim(`(trimmed: ${h.trimmedSize} B)`)}`],
      ["Exact SHA-256", h.exactSha256],
      ["Trimmed SHA-256", c.greenBold(h.trimmedSha256)],
    ]);
    railEnd(`Matches ${c.dim("solana-verify get-executable-hash")} and OtterSec`);
    return;
  }

  if (cmd === "build") {
    const cfg = loadVerifyConfig(cwd);
    const target = selectProgram(cfg, strFlag(flags, "library-name"));
    const mode: "local" | "docker" = flags.local ? "local" : "docker";
    const image = strFlag(flags, "base-image") || target.baseImage;

    if (!jsonMode) {
      banner(mode === "docker" ? "Reproducible Docker Build" : "Local Certified Lean Build");
      section(target.outputName);
      kvCard([
        ["Module", `${target.module} :: ${target.entrypoint}`],
        ["Project Dir", target.leanProject],
        ["Certify", target.certify ? c.green("enabled (--certify)") : c.amber("disabled")],
        ["Backend", mode === "docker" ? c.cyan(image) : "host lake / lean-svm"],
      ]);
    }

    const sp = startSpinner(
      mode === "docker" ? `Compiling inside ${image}` : `Building ${target.module} via lake`,
      jsonMode
    );
    let res;
    try {
      res = runBuild({
        cwd,
        target,
        mode,
        baseImage: image,
        silent: true,
      });
      sp.succeed(`Built ${target.outputName}.so (${formatBytes(res.hashes.size)})`);
    } catch (err) {
      sp.fail("Build failed");
      throw err;
    }

    if (jsonMode) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            mode,
            target: target.outputName,
            soPath: res.soPath,
            durationMs: res.durationMs,
            ...res.hashes,
          },
          null,
          2
        )
      );
      return;
    }

    kvCard([
      ["Output", res.soPath],
      ["Format", `${res.hashes.header.elfClass} ${res.hashes.header.sbpfVersion}`],
      ["Exact SHA-256", res.hashes.exactSha256],
      ["Trimmed SHA-256", c.greenBold(res.hashes.trimmedSha256)],
    ]);
    railEnd(`${c.bgGreen("BUILT")}  completed in ${formatDuration(res.durationMs)}`);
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

    if (!jsonMode) banner("Solana Mainnet / RPC Deploy");

    const { deployOrUpgradeProgram } = await import("./solana.js");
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
      silent: jsonMode,
    });

    if (jsonMode) {
      console.log(
        JSON.stringify(
          {
            ...summary,
            deployedSlot: summary.deployedSlot.toString(),
          },
          null,
          2
        )
      );
      if (!summary.exactMatch || !summary.trimmedMatch) process.exit(1);
      return;
    }

    section("Settled On-Chain State");
    kvCard([
      ["Program ID", c.cyanBold(summary.programId)],
      ["Deployed Slot", summary.deployedSlot.toString()],
      ["Transaction", summary.signature],
      ["Exact Match", summary.exactMatch ? c.green("MATCH") : c.red("MISMATCH")],
      ["Trimmed Match", summary.trimmedMatch ? c.green("MATCH") : c.red("MISMATCH")],
      ["Solscan", c.cyan(`https://solscan.io/account/${summary.programId}`)],
    ]);
    railEnd(
      summary.exactMatch && summary.trimmedMatch
        ? `${c.bgGreen("DEPLOYED")}  Next: push git commit and run ${c.cyan(`lean-svm-verify verify --program-id ${summary.programId}`)}`
        : c.bgRed("HASH MISMATCH")
    );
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

    if (!jsonMode) banner("OtterSec Remote Build Verification");

    const { verifyOnOtterSec } = await import("./ottersec.js");
    const res = await verifyOnOtterSec({
      rpcUrl,
      keypairPath: resolve(cwd, keypairPath),
      programId,
      gitUrl,
      commit,
      libraryName: target.outputName,
      baseImage,
      noPoll: Boolean(flags["no-poll"]),
      silent: jsonMode,
    });

    if (jsonMode) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }

    if (res.isVerified) {
      kvCard([
        ["Verified Hash", c.greenBold(res.onChainHash || "")],
        ["OtterSec", c.cyan(`https://verify.osec.io/status/${programId}`)],
        ["Solscan", c.cyan(`https://solscan.io/account/${programId}`)],
      ]);
      railEnd(`${c.bgGreen("VERIFIED")}  On-chain bytecode matches ${gitUrl}@${commit}`);
    } else {
      railEnd(`${c.bgCyan("QUEUED")}  Track job at https://verify.osec.io/job/${res.requestId}`);
    }
    return;
  }

  if (cmd === "metadata") {
    const rpcUrl = reqFlag(flags, "rpc", "SOLANA_RPC_URL");
    const keypairPath = reqFlag(flags, "keypair", "SOLANA_KEYPAIR");
    let programId = strFlag(flags, "program-id");
    if (!programId && existsSync(resolve(cwd, "lean-svm-verify.toml"))) {
      const cfg = loadVerifyConfig(cwd);
      const target = selectProgram(cfg, strFlag(flags, "library-name"));
      programId = target.programId;
    }
    if (!programId) {
      throw new Error("Missing --program-id (or program_id in lean-svm-verify.toml)");
    }

    if (!jsonMode) {
      banner("ProgramMetadata Upload");
      section(programId);
    }

    const res = uploadProgramMetadata({
      cwd,
      programId,
      keypairPath,
      rpcUrl,
      idlPath: strFlag(flags, "idl"),
      securityPath: strFlag(flags, "security"),
      silent: jsonMode,
    });

    if (jsonMode) {
      console.log(JSON.stringify({ ok: true, programId, uploaded: res.uploaded }, null, 2));
      return;
    }

    railEnd(`${c.bgGreen("UPDATED")}  Uploaded ${res.uploaded.join(", ")} for ${programId}`);
    return;
  }

  if (cmd === "status") {
    const rpcUrl = reqFlag(flags, "rpc", "SOLANA_RPC_URL");
    let programId = strFlag(flags, "program-id");
    let soFlag = strFlag(flags, "so");
    if ((!programId || !soFlag) && existsSync(resolve(cwd, "lean-svm-verify.toml"))) {
      const cfg = loadVerifyConfig(cwd);
      const libName = strFlag(flags, "library-name");
      if (libName || cfg.programs.length === 1) {
        const target = selectProgram(cfg, libName);
        if (!programId) programId = target.programId;
        if (!soFlag) {
          const candidate = resolve(cwd, "target", "deploy", `${target.outputName}.so`);
          if (existsSync(candidate)) soFlag = candidate;
        }
      }
    }
    if (!programId) {
      throw new Error("Missing --program-id (or program_id in lean-svm-verify.toml; pass --library-name for multi-program repos)");
    }
    const localHashes = soFlag ? hashElfFile(resolve(cwd, soFlag)) : undefined;

    if (!jsonMode) banner("On-Chain Verification Status");
    const sp = startSpinner(`Inspecting ${programId}`, jsonMode);
    const { inspectOnChainProgram } = await import("./solana.js");
    const info = await inspectOnChainProgram(rpcUrl, programId, localHashes?.size);
    let otter: any = null;
    try {
      const r = await fetch(`https://verify.osec.io/status/${programId}`);
      if (r.ok) otter = await r.json();
    } catch {}
    sp.succeed(`Fetched ProgramData at slot ${info.deployedSlot.toString()}`);

    const localMatch = localHashes ? info.trimmedSha256 === localHashes.trimmedSha256 : undefined;

    if (jsonMode) {
      console.log(
        JSON.stringify(
          {
            programId: info.programId,
            programDataPda: info.programDataPda,
            deployedSlot: info.deployedSlot.toString(),
            accountBytes: info.accountBytes,
            onChainTrimmedSha256: info.trimmedSha256,
            localTrimmedSha256: localHashes?.trimmedSha256,
            localMatch,
            ottersec: otter,
          },
          null,
          2
        )
      );
      return;
    }

    section(info.programId);
    const rows: Array<[string, string]> = [
      ["ProgramData PDA", info.programDataPda],
      ["Deployed Slot", info.deployedSlot.toString()],
      ["On-Chain Trimmed", c.green(info.trimmedSha256)],
    ];
    if (localHashes) {
      rows.push([
        "Local Trimmed",
        `${localHashes.trimmedSha256} ${localMatch ? c.green("(MATCH)") : c.red("(MISMATCH)")}`,
      ]);
    }
    if (otter) {
      rows.push([
        "OtterSec",
        otter.is_verified
          ? `${c.greenBold("VERIFIED")} ${c.dim(`commit=${otter.commit}`)}`
          : `${c.amber("UNVERIFIED")} ${c.dim(otter.message || "")}`,
      ]);
    } else {
      rows.push(["OtterSec", c.dim("unavailable")]);
    }
    rows.push(["Solscan", c.cyan(`https://solscan.io/account/${info.programId}`)]);
    kvCard(rows);

    const endBadge = otter?.is_verified ? c.bgGreen("VERIFIED") : c.bgAmber("UNVERIFIED");
    railEnd(`${endBadge}  https://verify.osec.io/status/${info.programId}`);
    return;
  }

  throw new Error(`Unknown command '${cmd}'. Run 'lean-svm-verify --help' for usage.`);
}

main().catch((err: any) => {
  const msg = err?.message || String(err);
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ ok: false, error: msg }));
  } else {
    printError(msg, "Run `lean-svm-verify --help` for usage and flags.");
  }
  process.exit(1);
});
