// Prints a human-readable summary of `npm audit --json` output (CI artifact). Usage: node scripts/audit-summary.mjs audit.json
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "audit.json";
const a = JSON.parse(readFileSync(file, "utf8"));
console.log("vulnerabilities:", JSON.stringify(a.metadata.vulnerabilities));
for (const [name, v] of Object.entries(a.vulnerabilities ?? {})) {
  const via = (Array.isArray(v.via) ? v.via : [])
    .map((x) => (typeof x === "string" ? x : x.title))
    .filter(Boolean);
  const fix =
    v.fixAvailable && v.fixAvailable.name
      ? `fix: ${v.fixAvailable.name}${v.fixAvailable.isSemVerMajor ? " (major)" : ""}`
      : "";
  console.log(
    `${v.severity.padEnd(9)} ${name.padEnd(34)} ${v.isDirect ? "direct    " : "transitive"} | ${[...new Set(via)].slice(0, 2).join(" ; ")} ${fix}`,
  );
}
