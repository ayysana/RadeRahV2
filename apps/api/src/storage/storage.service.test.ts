import { describe, expect, it } from "@jest/globals";
import type { AppConfigService } from "../config/index.js";
import { StorageService } from "./storage.service.js";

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
