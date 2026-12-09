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
  silent?: boolean;
}

export interface BuildResult {
  soPath: string;
  hashes: ElfHashes;
  durationMs: number;
}

export function runBuild(opts: BuildOptions): BuildResult {
  const { cwd, target, mode, silent } = opts;
  const start = Date.now();
  const deployDir = resolve(cwd, "target", "deploy");
  mkdirSync(deployDir, { recursive: true });
  const soPath = join(deployDir, `${target.outputName}.so`);
  const stdio = silent ? (["ignore", "pipe", "pipe"] as const) : ("inherit" as const);

  if (mode === "docker") {
    const image = opts.baseImage || target.baseImage;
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
      { cwd: absCwd, stdio: stdio as any }
    );
  } else {
    const projDir = resolve(cwd, target.leanProject);
    if (!existsSync(resolve(projDir, "lake-manifest.json"))) {
      execFileSync("lake", ["update"], { cwd: projDir, stdio: stdio as any });
    }
    execFileSync("lake", ["build", target.module], { cwd: projDir, stdio: stdio as any });
    const buildArgs = ["exe", "lean-svm", "build", target.module, target.entrypoint, "-o", soPath];
    if (target.certify) buildArgs.push("--certify");
    execFileSync("lake", buildArgs, { cwd: projDir, stdio: stdio as any });
  }

  if (!existsSync(soPath)) {
    throw new Error(`Expected output binary not found: ${soPath}`);
  }

  const hashes = hashElfFile(soPath);
  return { soPath, hashes, durationMs: Date.now() - start };
}
