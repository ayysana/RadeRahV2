// Generates apps/api/prisma/seed/reference-articles.ts verbatim from the approved article data.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
const root = process.argv[2];
const outfile = "/tmp/reference-articles.bundle.mjs";
await build({
  entryPoints: [resolve(root, "src/lib/articles.ts")],
  bundle: true,
  format: "esm",
  platform: "node",
  outfile,
  plugins: [
    {
      name: "raw-md",
      setup(b) {
        b.onResolve({ filter: /\.md\?raw$/ }, (args) => ({
          path: resolve(dirname(args.importer), args.path.replace(/\?raw$/, "")),
          namespace: "raw-md",
        }));
        b.onLoad({ filter: /.*/, namespace: "raw-md" }, (args) => ({
          contents: readFileSync(args.path, "utf8"),
          loader: "text",
        }));
      },
    },
  ],
  logLevel: "error",
});
const mod = await import(outfile);
const articles = mod.ARTICLES.map((a) => {
  // normalise to the API's article shape: kicker is stored joined, order → sortOrder, no invented date
  const { date, order, kicker, ...rest } = a;
  return {
    ...rest,
    kicker: kicker?.join(" / ") ?? null,
    sortOrder: order ?? 0,
    status: "PUBLISHED",
    publishedAt: date ? new Date(date).toISOString() : null,
  };
});
const json = JSON.stringify(articles, null, 2);
const out = `// GENERATED from src/lib/articles.ts (the approved magazine content) — do not edit by hand.
// Regenerate: node scripts/gen-reference-articles.mjs
import type { ArticleUpsertInput } from "@raderah/shared";

/** The four real engineering-magazine articles, published, verbatim. */
export const REFERENCE_ARTICLES: Array<ArticleUpsertInput & { status: "PUBLISHED"; publishedAt: string | null }> = ${json};
`;
writeFileSync(resolve(root, "apps/api/prisma/seed/reference-articles.ts"), out);
console.log("articles:", articles.length, "ids:", articles.map((a) => a.id).join(", "));
