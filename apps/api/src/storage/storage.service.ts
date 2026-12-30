import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { AppConfigService } from "../config/index.js";

export interface StoredObject {
  body: Uint8Array;
  contentType: string;
}

/**
 * Object storage behind an S3-compatible service (Garage self-hosted, or an Iranian provider).
 * `memory` keeps objects in the process (development/tests without a storage service) and is
 * refused in production. The API never exposes storage credentials to clients: downloads are
 * short-lived signed links (s3) or streamed (memory).
 */
@Injectable()
export class StorageService implements OnModuleDestroy {
  readonly driver: "memory" | "s3";
  readonly bucket: string;
  private readonly client?: S3Client;
  /** signs download links for the public endpoint when one is configured (nginx → object store); presigning is local, this client never connects */
  private readonly presignClient?: S3Client;
  private readonly memory = new Map<string, StoredObject>();
  private readonly logger = new Logger(StorageService.name);

  constructor(@Inject(AppConfigService) config: Pick<AppConfigService, "env">) {
    const env = config.env;
    this.driver = env.STORAGE_DRIVER;
    this.bucket = env.S3_BUCKET;
    if (this.driver === "s3") {
      const options = {
        region: env.S3_REGION,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
        credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      } as const;
      this.client = new S3Client({ endpoint: env.S3_ENDPOINT || undefined, ...options });
      // a link signed for host A is rejected by the object store when requested with host B (SigV4 covers Host),
      // so the signing client must carry exactly the host the browser will call
      this.presignClient = env.S3_PUBLIC_ENDPOINT
        ? new S3Client({ endpoint: env.S3_PUBLIC_ENDPOINT, ...options })
        : this.client;
    }
  }

  /** content-addressed key under a namespace: no client-controlled path parts */
  static keyFor(sha256Hex: string, ext: string): string {
    return `uploads/${sha256Hex.slice(0, 2)}/${sha256Hex}.${ext}`;
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    if (this.driver === "memory") {
      this.memory.set(key, { body, contentType });
      return;
    }
    await this.client!.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }

  async get(key: string): Promise<StoredObject | null> {
    if (this.driver === "memory") return this.memory.get(key) ?? null;
    try {
      const out = await this.client!.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return { body: await out.Body!.transformToByteArray(), contentType: out.ContentType ?? "application/octet-stream" };
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") return null;
      throw e;
    }
  }

  async delete(key: string): Promise<void> {
    if (this.driver === "memory") {
      this.memory.delete(key);
      return;
    }
    await this.client!.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /** short-lived signed download link (s3 only; the memory driver streams instead) */
  async downloadUrl(key: string, fileName: string, expiresSec: number): Promise<string | null> {
    if (!this.presignClient) return null;
    const cmd = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    });
    return getSignedUrl(this.presignClient, cmd, { expiresIn: expiresSec });
  }

  async check(): Promise<{ ok: boolean; latencyMs?: number; error?: string }> {
    const started = Date.now();
    try {
      if (this.client) await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return { ok: true, latencyMs: Date.now() - started };
    } catch (e) {
      return { ok: false, error: (e as { name?: string }).name ?? "error" };
    }
  }

  onModuleDestroy(): void {
    this.memory.clear();
    void this.logger;
  }
}
