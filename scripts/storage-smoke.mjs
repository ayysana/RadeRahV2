#!/usr/bin/env node
/**
 * Storage smoke test: put → get → signed link (fetched) → delete → bucket check against a real
 * S3-compatible endpoint (Garage, ArvanCloud, Liara, AWS S3…). Uses the API's compiled
 * `StorageService`, so it exercises exactly the production driver and SDK version.
 *
 *   S3_ENDPOINT=http://127.0.0.1:3900 S3_BUCKET=raderah S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… \
 *   node --env-file=<env file> scripts/storage-smoke.mjs
 *
 * With S3_PUBLIC_ENDPOINT (https://files.<domain>) the signed link is signed for that host and fetched
 * through it — after a deployment this proves the whole download path (nginx → object store) works.
 *
 * The API's environment schema is validated on import, so run it with a complete env file
 * (DATABASE_URL, the three keys/secrets); S3_REGION and S3_FORCE_PATH_STYLE are optional.
 *
 * Exit code 0 = every step succeeded; 3 = the object store is healthy on the private network but the public
 * endpoint was unreachable from this host (hairpin/DNS from inside the server; verify in a browser); 1 = failed.
 * No secret is printed.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dist = fileURLToPath(new URL("../apps/api/dist/src/storage/storage.service.js", import.meta.url));
if (!existsSync(dist)) {
  console.error("API is not built: run `npm run build -w @raderah/api` first");
  process.exit(2);
}
const { StorageService } = await import(dist);

const env = {
  STORAGE_DRIVER: "s3",
  S3_ENDPOINT: process.env.S3_ENDPOINT ?? "",
  S3_PUBLIC_ENDPOINT: process.env.S3_PUBLIC_ENDPOINT ?? "",
  S3_REGION: process.env.S3_REGION ?? "raderah",
  S3_BUCKET: process.env.S3_BUCKET ?? "",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "",
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY ?? "",
  S3_FORCE_PATH_STYLE: process.env.S3_FORCE_PATH_STYLE === "false" ? false : true,
};
const missing = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter(
  (k) => !env[k],
);
if (missing.length) {
  console.error(`missing settings: ${missing.join(", ")}`);
  process.exit(2);
}

const storage = new StorageService({ env });
const step = (name) => process.stdout.write(`${name.padEnd(28)} `);
let failed = false;
/** set when only the public endpoint (S3_PUBLIC_ENDPOINT) could not be reached from this host → exit 3 */
let publicUnreachable = null;
const ok = (detail = "") => console.log(`ok${detail ? `  ${detail}` : ""}`);
const bad = (e) => {
  failed = true;
  console.log(`FAILED — ${(e && e.message) || e}`);
};

const body = randomBytes(64 * 1024);
const sha = createHash("sha256").update(body).digest("hex");
const key = StorageService.keyFor(sha, "pdf");

try {
  step("put");
  const t0 = Date.now();
  await storage.put(key, body, "application/pdf");
  ok(`${body.length} B in ${Date.now() - t0} ms`);

  step("get (byte-identical)");
  const back = await storage.get(key);
  if (back && Buffer.from(back.body).equals(body)) ok(`content-type ${back.contentType}`);
  else throw new Error("bytes differ");

  step("get (missing key → null)");
  const none = await storage.get(`uploads/00/${sha}ff.pdf`);
  if (none === null) ok();
  else throw new Error("expected null");

  step(`signed link via ${process.env.S3_PUBLIC_ENDPOINT ? "S3_PUBLIC_ENDPOINT" : "S3_ENDPOINT"}`);
  const url = await storage.downloadUrl(key, "test.pdf", 60);
  let res;
  try {
    res = await fetch(url);
  } catch (e) {
    // the private path is fine, but the public endpoint is not reachable from here: DNS, the hairpin route
    // from inside the host back to its own published port, or the certificate — a browser must confirm
    if (!process.env.S3_PUBLIC_ENDPOINT) throw e;
    publicUnreachable = (e && e.cause?.code) || e.code || e.message;
    res = null;
  }
  if (res) {
    const bytes = Buffer.from(await res.arrayBuffer());
    const disposition = res.headers.get("content-disposition") ?? "";
    if (res.status === 200 && bytes.equals(body) && /attachment/.test(disposition))
      ok(`HTTP ${res.status}, ${disposition.split(";")[0]}`);
    else throw new Error(`HTTP ${res.status} (${bytes.length} bytes, ${disposition})`);
  } else console.log(`UNREACHABLE — ${publicUnreachable} (verify a download in the browser)`);

  step("delete");
  await storage.delete(key);
  if ((await storage.get(key)) === null) ok();
  else throw new Error("still there");

  step("bucket check");
  const check = await storage.check();
  if (check.ok) ok(`${check.latencyMs} ms`);
  else throw new Error(check.error);
} catch (e) {
  bad(e);
} finally {
  storage.onModuleDestroy();
}
if (failed) console.log("storage smoke: FAILED");
else if (publicUnreachable)
  console.log(
    "storage smoke: private path passed; public download endpoint unreachable from here (verify in a browser)",
  );
else console.log("storage smoke: all steps passed");
process.exit(failed ? 1 : publicUnreachable ? 3 : 0);
