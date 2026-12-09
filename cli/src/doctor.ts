import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  checkLeanSvmPin,
  loadVerifyConfig,
  readLeanToolchain,
  selectProgram,
} from "./config.js";

export type CheckStatus = "pass" | "warn" | "fail";

export interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail: string;
}

function tryExec(cmd: string, args: string[], cwd: string): { ok: boolean; stdout: string } {
  try {
    const out = execFileSync(cmd, args, {
      cwd,
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, stdout: out.trim() };
  } catch {
    return { ok: false, stdout: "" };
  }
}

export function runDoctor(cwd: string, libraryName?: string): { checks: DoctorCheck[]; ok: boolean } {
  const checks: DoctorCheck[] = [];

  // 1. lean-svm-verify.toml
  let cfg;
  try {
    cfg = loadVerifyConfig(cwd);
    checks.push({
      name: "lean-svm-verify.toml",
      status: "pass",
      detail: `${cfg.programs.length} target(s): ${cfg.programs.map((p) => p.outputName).join(", ")}`,
    });
  } catch (err: any) {
    checks.push({
      name: "lean-svm-verify.toml",
      status: "fail",
      detail: err.message,
    });
    return { checks, ok: false };
  }

  const targets = libraryName ? [selectProgram(cfg, libraryName)] : cfg.programs;

  for (const target of targets) {
    const projDir = resolve(cwd, target.leanProject);

    // 2. lean-toolchain vs lean_version
    const tc = readLeanToolchain(projDir);
    if (!tc) {
      checks.push({
        name: `lean-toolchain (${target.outputName})`,
        status: "fail",
        detail: `Missing lean-toolchain in ${target.leanProject}`,
      });
    } else {
      const cleanCfgVer = target.leanVersion.replace(/^v/, "");
      const matches = tc.includes(cleanCfgVer);
      checks.push({
        name: `lean-toolchain (${target.outputName})`,
        status: matches ? "pass" : "warn",
        detail: matches
          ? `${tc} matches lean_version=${target.leanVersion}`
          : `${tc} differs from lean_version=${target.leanVersion}`,
      });
    }

    // 3. lean-svm commit pin
    const pin = checkLeanSvmPin(projDir);
    if (!pin.found) {
      checks.push({
        name: `lean-svm dependency (${target.outputName})`,
        status: "warn",
        detail: "lean-svm not found in lakefile.toml / lakefile.lean",
      });
    } else if (!pin.pinned) {
      checks.push({
        name: `lean-svm commit pin (${target.outputName})`,
        status: "fail",
        detail: `Unpinned rev='${pin.rev ?? ""}'. Pin to an exact 40-char commit SHA for reproducible verification.`,
      });
    } else {
      checks.push({
        name: `lean-svm commit pin (${target.outputName})`,
        status: "pass",
        detail: `Pinned to ${pin.rev!.slice(0, 12)}`,
      });
    }

    // 4. lake-manifest.json
    const manifestExists = existsSync(resolve(projDir, "lake-manifest.json"));
    checks.push({
      name: `lake-manifest.json (${target.outputName})`,
      status: manifestExists ? "pass" : "warn",
      detail: manifestExists
        ? "Present (lockfile committed for deterministic builds)"
        : "Missing. Run `lake update` and commit lake-manifest.json for strict reproducibility.",
    });

    // 5. certify flag
    checks.push({
      name: `compiler certification (${target.outputName})`,
      status: target.certify ? "pass" : "warn",
      detail: target.certify
        ? "certify = true (--certify enabled)"
        : "certify = false (peephole pass enabled; set certify = true for certified builds)",
    });
  }

  // 6. Rust verification stubs
  const cargoTomlPath = resolve(cwd, "Cargo.toml");
  const cargoLockPath = resolve(cwd, "Cargo.lock");
  if (!existsSync(cargoTomlPath) || !existsSync(cargoLockPath)) {
    checks.push({
      name: "solana-verify stubs",
      status: "fail",
      detail: "Missing Cargo.toml or Cargo.lock. Run `lean-svm-verify init`.",
    });
  } else {
    const cargoText = readFileSync(cargoTomlPath, "utf-8");
    const missingNames = targets
      .map((t) => t.outputName)
      .filter((name) => !cargoText.includes(`"${name}"`) && !cargoText.includes(`"programs/${name}"`));
    checks.push({
      name: "solana-verify stubs",
      status: missingNames.length === 0 ? "pass" : "fail",
      detail:
        missingNames.length === 0
          ? "Cargo.toml and Cargo.lock match configured output_name(s)"
          : `Cargo.toml missing target(s): ${missingNames.join(", ")}. Re-run 'lean-svm-verify init'.`,
    });
  }

  // 7. Git state (clean working tree & remote)
  const gitStatus = tryExec("git", ["status", "--porcelain"], cwd);
  if (!gitStatus.ok) {
    checks.push({
      name: "git repository",
      status: "warn",
      detail: "Not a git repository (OtterSec remote verification requires a public GitHub repo)",
    });
  } else {
    const dirty = gitStatus.stdout.length > 0;
    const sha = tryExec("git", ["rev-parse", "--short", "HEAD"], cwd);
    checks.push({
      name: "git working tree",
      status: dirty ? "warn" : "pass",
      detail: dirty
        ? `Uncommitted changes present (HEAD=${sha.stdout || "none"}). Commit and push before remote verify.`
        : `Clean working tree at HEAD=${sha.stdout}`,
    });
  }

  // 8. Docker availability
  const docker = tryExec("docker", ["info", "--format", "{{.ServerVersion}}"], cwd);
  checks.push({
    name: "docker daemon",
    status: docker.ok ? "pass" : "warn",
    detail: docker.ok
      ? `Running (Docker ${docker.stdout})`
      : "Docker not available locally (required for local container builds; not required for --local builds or remote OtterSec verification)",
  });

  const ok = checks.every((c) => c.status !== "fail");
  return { checks, ok };
}
