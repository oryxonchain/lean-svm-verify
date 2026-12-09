import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@solana/web3.js";
import {
  DEFAULT_BUILDER_IMAGE,
  checkLeanSvmPin,
  parseVerifyConfig,
  selectProgram,
} from "../src/config.js";
import { computeElfHashes, isValidElf } from "../src/hash.js";
import { generateStubs, renderVerifyConfigToml } from "../src/stubs.js";
import { runDoctor } from "../src/doctor.js";
import { buildOtterVerifyIxData, deriveOtterPda } from "../src/ottersec.js";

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

test("computeElfHashes strips trailing zero bytes matching solana-verify", () => {
  const base = Buffer.alloc(64, 0x11);
  base[0] = 0x7f;
  base[1] = 0x45;
  base[2] = 0x4c;
  base[3] = 0x46;
  const padded = Buffer.concat([base, Buffer.alloc(32, 0x00)]);

  assert.equal(isValidElf(base), true);
  assert.equal(isValidElf(Buffer.from("not an elf")), false);

  const hBase = computeElfHashes(base);
  const hPadded = computeElfHashes(padded);
  assert.notEqual(hBase.exactSha256, hPadded.exactSha256);
  assert.equal(hBase.trimmedSha256, hPadded.trimmedSha256);
  assert.equal(hPadded.trimmedSize, 64);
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

    const docFail = runDoctor(dir);
    assert.equal(docFail.ok, false);

    // Fix pin to 40-char SHA + add lake-manifest.json
    writeFileSync(
      join(dir, "lakefile.toml"),
      `[[require]]\nname = "lean-svm"\ngit = "https://github.com/aeyakovenko/lean-svm.git"\nrev = "de0effd7627df27fd6d87f55d1af6ae1d15dac5f"\n`
    );
    writeFileSync(join(dir, "lake-manifest.json"), "{}\n");

    const pinGood = checkLeanSvmPin(dir);
    assert.equal(pinGood.pinned, true);
    const docPass = runDoctor(dir);
    assert.equal(docPass.ok, true);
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

  // First 8 bytes must match Update discriminant [219, 200, 88, 176, 158, 63, 253, 127]
  assert.deepEqual(
    Array.from(ix.subarray(0, 8)),
    [219, 200, 88, 176, 158, 63, 253, 127]
  );
  // Last 8 bytes must encode deployedSlot u64 LE
  assert.equal(ix.readBigUInt64LE(ix.length - 8), 479494638n);
});
