// @vitest-environment node — spawns bash; no DOM needed
/**
 * Operations scripts (scripts/*.sh) share `scripts/lib.sh`. The env-file loader replaced `source`:
 * a production env file must be data, never shell code, and must be read the way docker compose
 * reads it (inline comments, quotes) — otherwise every script sees `true  # comment` as a value.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const LIB = fileURLToPath(new URL("../scripts/lib.sh", import.meta.url));

let dir = "";
const dirs: string[] = [];
function fixture(content: string, mode?: number): string {
  dir = mkdtempSync(join(tmpdir(), "raderah-env-"));
  dirs.push(dir);
  const file = join(dir, "env");
  writeFileSync(file, content, { mode: 0o600 });
  if (mode !== undefined) chmodSync(file, mode);
  return file;
}
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Sources lib.sh in a fresh bash, loads the file, then prints the requested variables as KEY=[value]. */
function load(file: string, vars: string[]): ReturnType<typeof spawnSync> {
  const script =
    `. '${LIB}' 2>/dev/null || . '${LIB}'; load_env_file "$1"; ` +
    `for v in ${vars.join(" ")}; do printf '%s=[%s]\\n' "$v" "\${!v}"; done`;
  return spawnSync("bash", ["-c", script, "bash", file], {
    encoding: "utf8",
    env: { PATH: process.env.PATH },
  });
}

describe("load_env_file (scripts/lib.sh)", () => {
  it("reads comments, quotes and escapes the way docker compose reads an env file", () => {
    const file = fixture(
      [
        "# comment line",
        "RR_SERVER_NAME=raderah.ir                      # exact domain (no scheme)",
        "RR_TLS_ENABLED=true   # production must be HTTPS",
        "EMPTY=",
        'QUOTED="a b # c"',
        "SINGLE='$(touch PWN) $HOME `x`'",
        'DOUBLE="line1\\nline2 \\"q\\" back\\\\slash"',
        "DATABASE_URL=postgresql://raderah:p@ss:word@postgres:5432/raderah",
        "export EXPORTED=exported-value",
        "COMPOSE_PROJECT_NAME=raderah",
        "KEY_WITH_HASH=abc#def",
        "",
      ].join("\n"),
    );
    const out = load(file, [
      "RR_SERVER_NAME",
      "RR_TLS_ENABLED",
      "EMPTY",
      "QUOTED",
      "SINGLE",
      "DOUBLE",
      "DATABASE_URL",
      "EXPORTED",
      "COMPOSE_PROJECT_NAME",
      "KEY_WITH_HASH",
    ]);
    expect(out.stderr).toBe("");
    expect(out.stdout).toBe(
      [
        "RR_SERVER_NAME=[raderah.ir]",
        "RR_TLS_ENABLED=[true]",
        "EMPTY=[]",
        "QUOTED=[a b # c]",
        "SINGLE=[$(touch PWN) $HOME `x`]",
        'DOUBLE=[line1\nline2 "q" back\\slash]',
        "DATABASE_URL=[postgresql://raderah:p@ss:word@postgres:5432/raderah]",
        "EXPORTED=[exported-value]",
        "COMPOSE_PROJECT_NAME=[raderah]",
        "KEY_WITH_HASH=[abc#def]",
        "",
      ].join("\n"),
    );
    expect(existsSync(join(dir, "PWN"))).toBe(false); // the single-quoted command was data, not code
  });

  it("never evaluates the file: command substitution and variable references are refused", () => {
    const substitute = fixture(""); // the directory name is known after creation, so write the body afterwards
    const marker = join(dir, "pwned");
    writeFileSync(substitute, `A=$(touch ${marker})\n`);
    const refused = load(substitute, ["A"]);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(/env:1: A: variable references are not supported/);
    expect(existsSync(marker)).toBe(false);

    const reference = fixture("A=pre${HOME}post\nB=`id`\n");
    expect(load(reference, ["A"]).stderr).toMatch(/env:1: A: variable references are not supported/);
    expect(load(fixture('D="escaped \\$dollar"\n'), ["D"]).stderr).toMatch(
      /env:1: D: \\\$ in a double-quoted value/,
    );
  });

  it("refuses malformed lines and warns about a world-readable secret file", () => {
    expect(load(fixture("NOT_A_LINE\n"), ["X"]).stderr).toMatch(/env:1: expected KEY=value/);
    expect(load(fixture('A="unterminated\n'), ["A"]).stderr).toMatch(/env:1: A: unterminated quote/);
    const warn = load(fixture("A=1\n", 0o664), ["A"]);
    expect(warn.stdout).toBe("A=[1]\n");
    expect(warn.stderr).toMatch(/readable by group\/others \(mode 664\); run: chmod 600/);
  });
});
