/**
 * Verifies the built stylesheet still contains every rule of the approved preview design.
 * Usage: node scripts/css-preserve-check.mjs [preview.css] [dist/assets/*.css]
 * Exit code 0 = every preview rule is preserved (extra rules are reported, not fatal).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const norm = (css) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}>+,;:])\s*/g, "$1")
    .trim();

/** Very small CSS tokenizer: yields [selector, body] for top-level (and one nested @-block level) rules. */
const rules = (css) => {
  const out = [];
  let i = 0;
  const len = css.length;
  const walk = (end) => {
    while (i < len && i !== end) {
      const open = css.indexOf("{", i);
      if (open === -1 || open >= (end ?? len)) break;
      const sel = norm(css.slice(i, open));
      let depth = 1;
      let j = open + 1;
      while (j < len && depth > 0) {
        if (css[j] === "{") depth += 1;
        else if (css[j] === "}") depth -= 1;
        j += 1;
      }
      const body = css.slice(open + 1, j - 1);
      if (
        sel.startsWith("@media") ||
        sel.startsWith("@supports") ||
        sel.startsWith("@layer") ||
        sel.startsWith("@container")
      ) {
        const innerStart = i;
        i = open + 1;
        walk(j - 1);
        i = j;
        void innerStart;
      } else if (sel.startsWith("@keyframes") || sel.startsWith("@property")) {
        out.push([sel, norm(body)]);
        i = j;
      } else {
        out.push([sel, norm(body)]);
        i = j;
      }
    }
  };
  walk();
  return out;
};

const [previewPath = "/tmp/preview.css"] = process.argv.slice(2);
const distDir = "dist/assets";
const built = readdirSync(distDir)
  .filter((f) => f.endsWith(".css"))
  .map((f) => readFileSync(join(distDir, f), "utf8"))
  .join("\n");
const preview = readFileSync(previewPath, "utf8");
const builtSet = new Set(rules(built).map(([s, b]) => `${s}{${b}}`));
const previewRules = rules(preview);
/* theme variable blocks may only gain variables (new utility classes), never lose or change one */
const vars = (body) => Object.fromEntries([...body.matchAll(/(--[\w-]+):([^;]+)/g)].map((m) => [m[1], m[2]]));
const themeOk = (sel, body) => {
  if (sel !== ":root,:host" || builtSet.has(`${sel}{${body}}`)) return builtSet.has(`${sel}{${body}}`);
  const builtRoot = [...builtSet].find((r) => r.startsWith(":root,:host{"));
  if (!builtRoot) return false;
  const have = vars(builtRoot.slice(builtRoot.indexOf("{") + 1, -1));
  return Object.entries(vars(body)).every(([k, v]) => have[k] === v);
};
const missing = previewRules.filter(([s, b]) => !themeOk(s, b));
console.log(
  `preview rules: ${previewRules.length}, built rules: ${builtSet.size}, preserved: ${previewRules.length - missing.length}, added: ${builtSet.size - (previewRules.length - missing.length)}`,
);
for (const [s, b] of missing.slice(0, 20))
  console.log("MISSING:", s.slice(0, 100), "{", b.slice(0, 120), "}");
process.exit(missing.length ? 1 : 0);
