import { afterEach, describe, expect, it } from "@jest/globals";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppConfigService } from "../config/index.js";
import { StorageService } from "./storage.service.js";

const dirs: string[] = [];
const tmp = async () => {
  const dir = await mkdtemp(join(tmpdir(), "raderah-storage-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

const s3 = {
  STORAGE_DRIVER: "s3",
  S3_REGION: "raderah",
  S3_BUCKET: "raderah",
  S3_ACCESS_KEY_ID: "test-key",
  S3_SECRET_ACCESS_KEY: "test-secret",
  S3_FORCE_PATH_STYLE: true,
} as const;

const service = (overrides: Record<string, unknown>) =>
  new StorageService({ env: { ...s3, ...overrides } } as unknown as Pick<AppConfigService, "env">);

describe("presigned download links", () => {
  it("are signed for the endpoint the object store is reached on when no public endpoint is configured", async () => {
    const url = new URL((await service({ S3_ENDPOINT: "http://garage:3900", S3_PUBLIC_ENDPOINT: "" }).downloadUrl(
      "uploads/ab/abcd.pdf",
      "تمرین ۱.pdf",
      60,
    ))!);
    expect(url.origin).toBe("http://garage:3900");
    expect(url.pathname).toBe("/raderah/uploads/ab/abcd.pdf"); // path-style: bucket in the path
    expect(url.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(url.searchParams.get("X-Amz-Credential")).toMatch(/^test-key\/\d{8}\/raderah\/s3\/aws4_request$/);
  });

  it("carry exactly the public endpoint host when one is configured (browsers never see the private address)", async () => {
    const url = new URL(
      (await service({ S3_ENDPOINT: "http://garage:3900", S3_PUBLIC_ENDPOINT: "https://files.raderah.test" }).downloadUrl(
        "uploads/ab/abcd.pdf",
        "a.pdf",
        600,
      ))!,
    );
    expect(url.origin).toBe("https://files.raderah.test");
    expect(url.pathname).toBe("/raderah/uploads/ab/abcd.pdf");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(url.href).not.toContain("garage");
    // SigV4 signs the Host header: the link is only valid when requested with this host (nginx preserves it)
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("the in-memory driver has no links (the API streams the bytes instead)", async () => {
    expect(await service({ STORAGE_DRIVER: "memory", S3_ENDPOINT: "" }).downloadUrl("k", "a.pdf", 60)).toBeNull();
  });
});

describe("local-directory driver (development without an object store)", () => {
  it("keeps objects under STORAGE_LOCAL_DIR, returns the same bytes, exists/delete work, no download links", async () => {
    const dir = await tmp();
    const s = service({ STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: dir, S3_ENDPOINT: "" });
    expect(s.driver).toBe("local");
    const key = StorageService.keyFor("ab".repeat(32), "zip");
    expect(await s.exists(key)).toBe(false);
    expect(await s.get(key)).toBeNull();
    const body = new Uint8Array([1, 2, 3, 250]);
    await s.put(key, body, "application/zip");
    expect(await s.exists(key)).toBe(true);
    expect(await readFile(join(dir, key))).toEqual(Buffer.from(body)); // nested directories are created
    expect((await s.get(key))!.body).toEqual(body);
    expect(await s.downloadUrl(key, "a.zip", 60)).toBeNull(); // streamed by the API instead
    await s.delete(key);
    expect(await s.exists(key)).toBe(false);
    await s.delete(key); // idempotent
    expect(await s.check()).toEqual(expect.objectContaining({ ok: true }));
  });

  it("refuses keys that would escape the directory and resolves a relative directory against the cwd", async () => {
    const dir = await tmp();
    const s = service({ STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: dir, S3_ENDPOINT: "" });
    await expect(s.put("../escape.txt", new Uint8Array([1]), "text/plain")).rejects.toThrow(/escapes the local directory/);
    await expect(s.get("../escape.txt")).rejects.toThrow(/escapes the local directory/);
    await expect(s.exists("../escape.txt")).rejects.toThrow(/escapes the local directory/);
    await expect(s.delete("../escape.txt")).rejects.toThrow(/escapes the local directory/);
    const relative = new StorageService({
      env: { ...s3, STORAGE_DRIVER: "local", STORAGE_LOCAL_DIR: join(dir, "nested/objects") },
    } as unknown as Pick<AppConfigService, "env">);
    const key = StorageService.keyFor("cd".repeat(32), "pdf");
    await relative.put(key, new Uint8Array([7]), "application/pdf");
    expect(await readFile(join(dir, "nested/objects", key))).toEqual(Buffer.from([7]));
  });
});
