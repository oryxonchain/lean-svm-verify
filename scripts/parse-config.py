#!/usr/bin/env python3
"""
Zero-dependency TOML config parser for lean-svm-verify.toml.
Works on Python 3.10+ (including Ubuntu 22.04 default python3 without tomllib).
Supports both single-program [build] and multi-program [[program]] tables.
"""
import json
import os
import re
import sys


def strip_comment(line: str) -> str:
    in_str = False
    quote = ""
    escaped = False
    for idx, ch in enumerate(line):
        if escaped:
            escaped = False
            continue
        if in_str:
            if ch == "\\" and quote == '"':
                escaped = True
            elif ch == quote:
                in_str = False
        else:
            if ch in ('"', "'"):
                in_str = True
                quote = ch
            elif ch == "#":
                return line[:idx]
    return line


def parse_scalar(raw: str):
    val = raw.strip()
    if not val:
        return ""
    if (val.startswith('"') and val.endswith('"')) or (
        val.startswith("'") and val.endswith("'")
    ):
        inner = val[1:-1]
        if val.startswith('"'):
            inner = (
                inner.replace('\\"', '"')
                .replace("\\n", "\n")
                .replace("\\t", "\t")
                .replace("\\\\", "\\")
            )
        return inner
    lower = val.lower()
    if lower == "true":
        return True
    if lower == "false":
        return False
    if re.fullmatch(r"-?\d+", val):
        return int(val)
    return val


def parse_toml(text: str) -> dict:
    try:
        import tomllib  # type: ignore

        return tomllib.loads(text)
    except ImportError:
        pass

    root: dict = {}
    current = root
    for raw_line in text.splitlines():
        line = strip_comment(raw_line).strip()
        if not line:
            continue
        if line.startswith("[[") and line.endswith("]]"):
            key = line[2:-2].strip()
            arr = root.setdefault(key, [])
            if not isinstance(arr, list):
                raise ValueError(f"Duplicate non-array table: {key}")
            entry: dict = {}
            arr.append(entry)
            current = entry
            continue
        if line.startswith("[") and line.endswith("]"):
            key = line[1:-1].strip()
            parts = [p.strip() for p in key.split(".")]
            target = root
            for p in parts:
                target = target.setdefault(p, {})
            current = target
            continue
        if "=" not in line:
            raise ValueError(f"Invalid TOML line: {raw_line}")
        k, v = line.split("=", 1)
        current[k.strip()] = parse_scalar(v)
    return root


def load_programs(config_path: str) -> tuple[dict, list[dict]]:
    with open(config_path, "r", encoding="utf-8") as f:
        data = parse_toml(f.read())

    build = data.get("build", {}) if isinstance(data.get("build"), dict) else {}
    raw_programs = data.get("program", [])
    if isinstance(raw_programs, list) and len(raw_programs) > 0:
        programs = []
        for idx, p in enumerate(raw_programs):
            if not isinstance(p, dict):
                raise ValueError(f"Invalid [[program]] entry at index {idx}")
            merged = {
                "lean_version": p.get("lean_version", build.get("lean_version", "")),
                "lean_project": p.get("lean_project", build.get("lean_project", ".")),
                "module": p.get("module", ""),
                "entrypoint": p.get("entrypoint", ""),
                "output_name": p.get("output_name", ""),
                "certify": p.get("certify", build.get("certify", True)),
            }
            programs.append(merged)
    else:
        programs = [
            {
                "lean_version": build.get("lean_version", ""),
                "lean_project": build.get("lean_project", "."),
                "module": build.get("module", ""),
                "entrypoint": build.get("entrypoint", ""),
                "output_name": build.get("output_name", ""),
                "certify": build.get("certify", True),
            }
        ]

    for p in programs:
        if not p["module"] or not p["entrypoint"] or not p["output_name"]:
            raise ValueError(
                "Each program requires module, entrypoint, and output_name in lean-svm-verify.toml"
            )
        if not re.fullmatch(r"[A-Za-z0-9_]+", str(p["output_name"])):
            raise ValueError(
                f"output_name must match [A-Za-z0-9_]+ (got {p['output_name']!r})"
            )
        if isinstance(p["certify"], str):
            p["certify"] = p["certify"].lower() == "true"
        else:
            p["certify"] = bool(p["certify"])

    return build, programs


def main() -> int:
    args = sys.argv[1:]
    config_path = "lean-svm-verify.toml"
    library_name = None
    as_json = False

    i = 0
    while i < len(args):
        a = args[i]
        if a == "--config" and i + 1 < len(args):
            config_path = args[i + 1]
            i += 2
        elif a == "--library-name" and i + 1 < len(args):
            library_name = args[i + 1]
            i += 2
        elif a == "--json":
            as_json = True
            i += 1
        else:
            print(f"[lean-svm-verify] Unknown parser argument: {a}", file=sys.stderr)
            return 2

    if not os.path.isfile(config_path):
        print(f"[lean-svm-verify] Config not found: {config_path}", file=sys.stderr)
        return 1

    try:
        build, programs = load_programs(config_path)
    except Exception as exc:
        print(f"[lean-svm-verify] Config error: {exc}", file=sys.stderr)
        return 1

    if library_name:
        matches = [p for p in programs if p["output_name"] == library_name]
        if not matches:
            avail = ", ".join(p["output_name"] for p in programs)
            print(
                f"[lean-svm-verify] Program '{library_name}' not found in {config_path} (available: {avail})",
                file=sys.stderr,
            )
            return 1
        selected = matches
    else:
        selected = programs

    if as_json:
        print(json.dumps({"build": build, "programs": selected}, indent=2))
        return 0

    for p in selected:
        # Tab-separated fields safe for shell read
        print(
            "\t".join(
                [
                    str(p["output_name"]),
                    str(p["module"]),
                    str(p["entrypoint"]),
                    str(p["lean_project"]),
                    str(p["lean_version"]),
                    "true" if p["certify"] else "false",
                ]
            )
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
