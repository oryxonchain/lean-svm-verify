import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@solana/web3.js";
import {
  DEFAULT_BUILDER_IMAGE,
  checkLeanSvmPin,
  parseVerifyConfig,
  selectProgram,
} from "../src/config.js";
import { computeElfHashes, inspectElfHeader, isValidElf } from "../src/hash.js";
import { generateStubs, renderVerifyConfigToml } from "../src/stubs.js";
import { runDoctor } from "../src/doctor.js";
import { buildOtterVerifyIxData, deriveOtterPda } from "../src/ottersec.js";
import { CLI_VERSION, formatBytes, formatDuration, renderProgressBar } from "../src/ui.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI_BIN = resolve(__dirname, "..", "src", "index.js");
const REPO_ROOT = resolve(__dirname, "..", "..", "..");
const COUNTER_DIR = resolve(REPO_ROOT, "examples", "counter");

function makeFakeSbpfElf(size = 96, trailingZeros = 0): Buffer {
  const buf = Buffer.alloc(size + trailingZeros, 0x00);
  // ELF64 LE magic + header
  buf[0] = 0x7f;
  buf[1] = 0x45;
  buf[2] = 0x4c;
  buf[3] = 0x46;
  buf[4] = 2; // ELF64
  buf[5] = 1; // little-endian
  buf.writeUInt16LE(0x107, 18); // Solana sBPF
  buf.writeUInt32LE(3, 48); // sBPF v3
  buf[size - 1] = 0x95; // non-zero sentinel right before trailing zero padding
  return buf;
}

function runCli(args: string[], cwd: string, envExtra?: Record<string, string>) {
  return spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd,
    encoding: "utf-8",
    env: { ...process.env, NO_COLOR: "1", ...envExtra },
  });
}

test("parseVerifyConfig handles legacy [build] single-program format", () => {
  const toml = `
[build]
lean_version = "v4.36.0" # inline comment
lean_project = "contracts"
module = "PqcExamples.FalconRegistry"
entrypoint = "PqcExamples.FalconRegistry.entrypoint"
output_name = "falcon_registry"
certify = true
`;
  const cfg = parseVerifyConfig(toml);
  assert.equal(cfg.programs.length, 1);
  assert.equal(cfg.programs[0].outputName, "falcon_registry");
  assert.equal(cfg.programs[0].leanProject, "contracts");
  assert.equal(cfg.programs[0].certify, true);
  assert.equal(cfg.programs[0].baseImage, DEFAULT_BUILDER_IMAGE);
});

test("parseVerifyConfig handles multi-program [[program]] and --library-name selection", () => {
  const toml = `
[build]
lean_version = "v4.36.0"
certify = true

[[program]]
module = "App.Vault"
entrypoint = "App.Vault.entrypoint"
output_name = "app_vault"

[[program]]
module = "App.Registry"
entrypoint = "App.Registry.entrypoint"
output_name = "app_registry"
lean_project = "sub"
certify = false
`;
  const cfg = parseVerifyConfig(toml);
  assert.equal(cfg.programs.length, 2);
  assert.throws(() => selectProgram(cfg), /Multiple programs configured/);
  const reg = selectProgram(cfg, "app_registry");
  assert.equal(reg.leanProject, "sub");
  assert.equal(reg.certify, false);
  const vault = selectProgram(cfg, "app_vault");
  assert.equal(vault.certify, true);
});

test("computeElfHashes inspects sBPF v3 ELF64 header and strips trailing zeros", () => {
  const base = makeFakeSbpfElf(80, 0);
  const padded = makeFakeSbpfElf(80, 32);

  assert.equal(isValidElf(base), true);
  assert.equal(isValidElf(Buffer.from("not an elf")), false);

  const hdr = inspectElfHeader(base);
  assert.equal(hdr.elfClass, "ELF64");
  assert.equal(hdr.endianness, "LE");
  assert.equal(hdr.machine, 0x107);
  assert.equal(hdr.sbpfVersion, "sBPF v3");

  const hBase = computeElfHashes(base);
  const hPadded = computeElfHashes(padded);
  assert.notEqual(hBase.exactSha256, hPadded.exactSha256);
  assert.equal(hBase.trimmedSha256, hPadded.trimmedSha256);
  assert.equal(hPadded.trimmedSize, 80);
});

test("generateStubs + runDoctor pass on valid pinned project and fail on unpinned rev", () => {
  const dir = mkdtempSync(join(tmpdir(), "lsv-test-"));
  try {
    writeFileSync(join(dir, "lean-toolchain"), "leanprover/lean4:v4.36.0\n");
    writeFileSync(
      join(dir, "lakefile.toml"),
      `[[require]]\nname = "lean-svm"\ngit = "https://github.com/aeyakovenko/lean-svm.git"\nrev = "main"\n`
    );
    writeFileSync(
      join(dir, "lean-svm-verify.toml"),
      renderVerifyConfigToml({
        module: "Counter",
        entrypoint: "Counter.entrypoint",
        outputName: "lean_counter",
        leanProject: ".",
        leanVersion: "v4.36.0",
        certify: true,
      })
    );

    const cfg = parseVerifyConfig(readFileSync(join(dir, "lean-svm-verify.toml"), "utf-8"));
    const files = generateStubs(dir, cfg, { withSecurity: true });
    assert.ok(files.includes("Cargo.toml"));
    assert.ok(files.includes("Cargo.lock"));
    assert.ok(files.includes("src/lib.rs"));
    assert.ok(files.includes("security.json"));

    const pinBad = checkLeanSvmPin(dir);
    assert.equal(pinBad.found, true);
    assert.equal(pinBad.pinned, false);
    assert.equal(runDoctor(dir).ok, false);

    writeFileSync(
      join(dir, "lakefile.toml"),
      `[[require]]\nname = "lean-svm"\ngit = "https://github.com/aeyakovenko/lean-svm.git"\nrev = "de0effd7627df27fd6d87f55d1af6ae1d15dac5f"\n`
    );
    writeFileSync(join(dir, "lake-manifest.json"), "{}\n");

    assert.equal(checkLeanSvmPin(dir).pinned, true);
    assert.equal(runDoctor(dir).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("generateStubs generates Cargo workspace for multi-program config", () => {
  const dir = mkdtempSync(join(tmpdir(), "lsv-multi-"));
  try {
    const cfg = parseVerifyConfig(`
[[program]]
module = "A"
entrypoint = "A.entry"
output_name = "prog_a"

[[program]]
module = "B"
entrypoint = "B.entry"
output_name = "prog_b"
`);
    const written = generateStubs(dir, cfg);
    assert.ok(written.includes("programs/prog_a/Cargo.toml"));
    assert.ok(written.includes("programs/prog_b/Cargo.toml"));
    const rootCargo = readFileSync(join(dir, "Cargo.toml"), "utf-8");
    assert.ok(rootCargo.includes("[workspace]"));
    assert.ok(rootCargo.includes('"programs/prog_a"'));
    assert.ok(rootCargo.includes('"programs/prog_b"'));
    const memberCargo = readFileSync(join(dir, "programs", "prog_a", "Cargo.toml"), "utf-8");
    assert.ok(!memberCargo.includes("[workspace"), "member Cargo.toml must not declare a nested [workspace]");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildOtterVerifyIxData encodes exact solana-verify 0.6.1 Borsh layout", () => {
  const signer = Keypair.generate().publicKey;
  const program = Keypair.generate().publicKey;
  const pda = deriveOtterPda(signer, program);
  assert.equal(pda.toBytes().length, 32);

  const ix = buildOtterVerifyIxData({
    isUpdate: true,
    gitUrl: "https://github.com/oryxonchain/lean-pqc",
    commit: "d907b86",
    libraryName: "falcon_registry",
    baseImage: DEFAULT_BUILDER_IMAGE,
    deployedSlot: 479494638n,
  });

  assert.deepEqual(Array.from(ix.subarray(0, 8)), [219, 200, 88, 176, 158, 63, 253, 127]);
  assert.equal(ix.readBigUInt64LE(ix.length - 8), 479494638n);
});

test("UI formatters produce clean deterministic strings", () => {
  assert.equal(formatDuration(450), "450ms");
  assert.equal(formatDuration(2340), "2.3s");
  assert.equal(formatDuration(125_000), "2m 5s");
  assert.equal(formatBytes(512), "512 B");
  assert.ok(formatBytes(42376).includes("41.4 KB"));
  const bar = renderProgressBar(24, 48, 10);
  assert.ok(bar.includes("24/48"));
  assert.ok(bar.includes("50%"));
});

test("CLI subprocess: --version, --help, init, doctor --json, hash --json, and error handling", () => {
  const dir = mkdtempSync(join(tmpdir(), "lsv-e2e-"));
  try {
    // --version
    const ver = runCli(["--version"], dir);
    assert.equal(ver.status, 0);
    assert.equal(ver.stdout.trim(), CLI_VERSION);

    // --help
    const help = runCli(["--help"], dir);
    assert.equal(help.status, 0);
    assert.ok(help.stdout.includes("lean-svm-verify"));
    assert.ok(help.stdout.includes("doctor"));

    // init in fresh temp dir
    writeFileSync(join(dir, "lean-toolchain"), "leanprover/lean4:v4.36.0\n");
    writeFileSync(
      join(dir, "lakefile.toml"),
      `[[require]]\nname = "lean-svm"\ngit = "https://github.com/aeyakovenko/lean-svm.git"\nrev = "de0effd7627df27fd6d87f55d1af6ae1d15dac5f"\n`
    );
    writeFileSync(join(dir, "lake-manifest.json"), "{}\n");

    const initRes = runCli(
      [
        "init",
        "--module",
        "Demo",
        "--entrypoint",
        "Demo.entrypoint",
        "--output-name",
        "demo_prog",
        "--with-security",
        "--json",
      ],
      dir
    );
    assert.equal(initRes.status, 0, initRes.stderr);
    const initJson = JSON.parse(initRes.stdout);
    assert.equal(initJson.ok, true);
    assert.ok(initJson.files.includes("lean-svm-verify.toml"));
    assert.ok(initJson.files.includes("Cargo.toml"));
    assert.ok(initJson.files.includes("security.json"));

    // doctor --json
    const docRes = runCli(["doctor", "--json"], dir);
    assert.equal(docRes.status, 0, docRes.stderr);
    const docJson = JSON.parse(docRes.stdout);
    assert.equal(docJson.ok, true);
    assert.equal(docJson.summary.failed, 0);

    // hash valid ELF --json
    const elfPath = join(dir, "demo.so");
    writeFileSync(elfPath, makeFakeSbpfElf(128, 16));
    const hashRes = runCli(["hash", elfPath, "--json"], dir);
    assert.equal(hashRes.status, 0, hashRes.stderr);
    const hashJson = JSON.parse(hashRes.stdout);
    assert.equal(hashJson.size, 144);
    assert.equal(hashJson.trimmedSize, 128);
    assert.equal(hashJson.header.sbpfVersion, "sBPF v3");

    // hash invalid file -> exit 1 + JSON error
    const badPath = join(dir, "bad.bin");
    writeFileSync(badPath, "not an elf");
    const badRes = runCli(["hash", badPath, "--json"], dir);
    assert.equal(badRes.status, 1);
    const badJson = JSON.parse(badRes.stdout);
    assert.equal(badJson.ok, false);
    assert.ok(badJson.error.includes("Invalid ELF"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI subprocess: examples/counter passes doctor --json and parses cleanly", () => {
  if (!existsSync(COUNTER_DIR)) return;
  const docRes = runCli(["doctor", "--json"], COUNTER_DIR);
  assert.equal(docRes.status, 0, docRes.stdout + docRes.stderr);
  const docJson = JSON.parse(docRes.stdout);
  assert.equal(docJson.ok, true);
  assert.equal(docJson.summary.failed, 0);
  // Also ensure Python parser agrees with CLI parser on examples/counter
  const pyBin = process.platform === "win32" ? "python" : "python3";
  const pyOut = execFileSync(
    pyBin,
    [resolve(REPO_ROOT, "scripts", "parse-config.py"), "--config", join(COUNTER_DIR, "lean-svm-verify.toml"), "--json"],
    { encoding: "utf-8" }
  );
  const pyJson = JSON.parse(pyOut);
  assert.equal(pyJson.programs[0].output_name, "lean_counter");
  assert.equal(pyJson.programs[0].certify, true);
});
