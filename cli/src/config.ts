import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const DEFAULT_BUILDER_IMAGE = "ghcr.io/oryxonchain/lean-svm-builder:v4.36.0-5";
export const DEFAULT_LEAN_VERSION = "v4.36.0";
export const DEFAULT_SOLANA_VERSION = "4.4.2";

export interface ProgramTarget {
  outputName: string;
  module: string;
  entrypoint: string;
  leanProject: string;
  leanVersion: string;
  certify: boolean;
  baseImage: string;
  programId?: string;
}

export interface VerifyConfig {
  programs: ProgramTarget[];
  rawBuild: Record<string, string | boolean | number>;
}

function stripComment(line: string): string {
  let inStr = false;
  let quote = "";
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inStr) {
      if (ch === "\\" && quote === '"') escaped = true;
      else if (ch === quote) inStr = false;
    } else {
      if (ch === '"' || ch === "'") {
        inStr = true;
        quote = ch;
      } else if (ch === "#") {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function parseScalar(raw: string): string | boolean | number {
  const val = raw.trim();
  if (!val) return "";
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    const inner = val.slice(1, -1);
    if (val.startsWith('"')) {
      return inner
        .replace(/\\"/g, '"')
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, "\t")
        .replace(/\\\\/g, "\\");
    }
    return inner;
  }
  if (val.toLowerCase() === "true") return true;
  if (val.toLowerCase() === "false") return false;
  if (/^-?\d+$/.test(val)) return Number(val);
  return val;
}

export function parseSimpleToml(text: string): Record<string, any> {
  const root: Record<string, any> = {};
  let current: Record<string, any> = root;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    if (line.startsWith("[[") && line.endsWith("]]")) {
      const key = line.slice(2, -2).trim();
      if (!Array.isArray(root[key])) root[key] = [];
      const entry: Record<string, any> = {};
      root[key].push(entry);
      current = entry;
      continue;
    }
    if (line.startsWith("[") && line.endsWith("]")) {
      const key = line.slice(1, -1).trim();
      const parts = key.split(".").map((p) => p.trim());
      let target: Record<string, any> = root;
      for (const p of parts) {
        if (!target[p] || typeof target[p] !== "object") target[p] = {};
        target = target[p];
      }
      current = target;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq === -1) throw new Error(`Invalid TOML line: ${rawLine}`);
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1);
    current[k] = parseScalar(v);
  }
  return root;
}

export function parseVerifyConfig(text: string): VerifyConfig {
  const data = parseSimpleToml(text);
  const build: Record<string, any> = data.build && typeof data.build === "object" ? data.build : {};
  const rawList: Record<string, any>[] =
    Array.isArray(data.program) && data.program.length > 0 ? data.program : [build];

  const programs: ProgramTarget[] = rawList.map((p, idx) => {
    const outputName = String(p.output_name ?? build.output_name ?? "").trim();
    const mod = String(p.module ?? build.module ?? "").trim();
    const entrypoint = String(p.entrypoint ?? build.entrypoint ?? "").trim();
    const leanProject = String(p.lean_project ?? build.lean_project ?? ".").trim() || ".";
    const leanVersion = String(p.lean_version ?? build.lean_version ?? DEFAULT_LEAN_VERSION).trim();
    const baseImage = String(p.base_image ?? build.base_image ?? DEFAULT_BUILDER_IMAGE).trim();
    const rawCert = p.certify ?? build.certify ?? true;
    const certify = typeof rawCert === "boolean" ? rawCert : String(rawCert).toLowerCase() === "true";
    const programId = p.program_id ? String(p.program_id).trim() : build.program_id ? String(build.program_id).trim() : undefined;

    if (!outputName || !mod || !entrypoint) {
      throw new Error(`Program entry #${idx + 1} requires module, entrypoint, and output_name`);
    }
    if (!/^[A-Za-z0-9_]+$/.test(outputName)) {
      throw new Error(`Invalid output_name '${outputName}': must match [A-Za-z0-9_]+`);
    }
    return { outputName, module: mod, entrypoint, leanProject, leanVersion, certify, baseImage, programId };
  });

  const seen = new Set<string>();
  for (const p of programs) {
    if (seen.has(p.outputName)) {
      throw new Error(`Duplicate output_name '${p.outputName}' in lean-svm-verify.toml`);
    }
    seen.add(p.outputName);
  }

  return { programs, rawBuild: build };
}

export function loadVerifyConfig(cwd: string, configRel = "lean-svm-verify.toml"): VerifyConfig {
  const fullPath = resolve(cwd, configRel);
  if (!existsSync(fullPath)) {
    throw new Error(`Config file not found: ${fullPath}`);
  }
  return parseVerifyConfig(readFileSync(fullPath, "utf-8"));
}

export function selectProgram(cfg: VerifyConfig, libraryName?: string): ProgramTarget {
  if (!libraryName) {
    if (cfg.programs.length === 1) return cfg.programs[0];
    const names = cfg.programs.map((p) => p.outputName).join(", ");
    throw new Error(`Multiple programs configured (${names}). Pass --library-name <name>.`);
  }
  const found = cfg.programs.find((p) => p.outputName === libraryName);
  if (!found) {
    const names = cfg.programs.map((p) => p.outputName).join(", ");
    throw new Error(`Program '${libraryName}' not found in lean-svm-verify.toml (available: ${names})`);
  }
  return found;
}

export interface LakePinStatus {
  found: boolean;
  pinned: boolean;
  rev?: string;
}

export function checkLeanSvmPin(projectDir: string): LakePinStatus {
  const lakeToml = resolve(projectDir, "lakefile.toml");
  if (existsSync(lakeToml)) {
    const text = readFileSync(lakeToml, "utf-8");
    const blocks = text.split(/\[\[require\]\]/);
    for (const blk of blocks.slice(1)) {
      if (/name\s*=\s*"lean-svm"/.test(blk)) {
        const m = blk.match(/rev\s*=\s*"([^"]+)"/);
        const rev = m ? m[1] : undefined;
        const pinned = Boolean(rev && /^[0-9a-f]{40}$/i.test(rev));
        return { found: true, pinned, rev };
      }
    }
  }
  const lakeLean = resolve(projectDir, "lakefile.lean");
  if (existsSync(lakeLean)) {
    const text = readFileSync(lakeLean, "utf-8");
    if (/lean-svm/.test(text)) {
      const m = text.match(/@\s*"([0-9a-f]{40})"/i);
      return { found: true, pinned: Boolean(m), rev: m ? m[1] : undefined };
    }
  }
  return { found: false, pinned: false };
}

export function readLeanToolchain(projectDir: string): string | null {
  const tcPath = resolve(projectDir, "lean-toolchain");
  if (!existsSync(tcPath)) return null;
  return readFileSync(tcPath, "utf-8").trim();
}
