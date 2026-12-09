import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { ProgramTarget } from "./config.js";
import { ElfHashes, hashElfFile } from "./hash.js";

export interface BuildOptions {
  cwd: string;
  target: ProgramTarget;
  mode: "local" | "docker";
  baseImage?: string;
}

export interface BuildResult {
  soPath: string;
  hashes: ElfHashes;
}

export function runBuild(opts: BuildOptions): BuildResult {
  const { cwd, target, mode } = opts;
  const deployDir = resolve(cwd, "target", "deploy");
  mkdirSync(deployDir, { recursive: true });
  const soPath = join(deployDir, `${target.outputName}.so`);

  if (mode === "docker") {
    const image = opts.baseImage || target.baseImage;
    console.log(`[lean-svm-verify] Running reproducible Docker build (${image})`);
    const absCwd = resolve(cwd);
    execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "-v",
        `${absCwd}:/build`,
        "-w",
        "/build",
        image,
        "cargo",
        "build-sbf",
        "--library-name",
        target.outputName,
      ],
      { cwd: absCwd, stdio: "inherit" }
    );
  } else {
    const projDir = resolve(cwd, target.leanProject);
    console.log(`[lean-svm-verify] Running local Lean build in ${projDir}`);
    if (!existsSync(resolve(projDir, "lake-manifest.json"))) {
      console.log("[lean-svm-verify] lake-manifest.json missing; running `lake update`...");
      execFileSync("lake", ["update"], { cwd: projDir, stdio: "inherit" });
    }
    execFileSync("lake", ["build", target.module], { cwd: projDir, stdio: "inherit" });
    const buildArgs = ["exe", "lean-svm", "build", target.module, target.entrypoint, "-o", soPath];
    if (target.certify) buildArgs.push("--certify");
    execFileSync("lake", buildArgs, { cwd: projDir, stdio: "inherit" });
  }

  if (!existsSync(soPath)) {
    throw new Error(`Expected output binary not found: ${soPath}`);
  }

  const hashes = hashElfFile(soPath);
  return { soPath, hashes };
}
