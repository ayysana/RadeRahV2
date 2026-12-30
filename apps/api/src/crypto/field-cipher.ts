import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

/**
 * Deterministic authenticated encryption for personal-data columns (phone, e-mail) with AES-256-GCM.
 * The IV is derived from (key, plaintext) so the same value always yields the same ciphertext: equality
 * lookups and UNIQUE indexes keep working while the column (and every backup) holds no readable PII.
 * What it leaks: equality of values — nothing more (GCM integrity tag covers the ciphertext).
 */
const TAG_BYTES = 16;

/** A sealed value that cannot be opened with this key (key loss/rotation or corrupted data). */
export class FieldCipherError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FieldCipherError";
  }
}

export class FieldCipher {
  private readonly encKey: Buffer;
  private readonly ivKey: Buffer;

  constructor(base64Key: string) {
    const key = Buffer.from(base64Key, "base64");
    if (key.length !== 32) throw new Error("FieldCipher key must be exactly 32 bytes (base64 of 32 bytes)");
    this.encKey = createHmac("sha256", key).update("raderah/field/v1/enc").digest();
    this.ivKey = createHmac("sha256", key).update("raderah/field/v1/iv").digest();
  }

  encrypt(plaintext: string): string {
    const iv = createHmac("sha256", this.ivKey).update(plaintext, "utf8").digest().subarray(0, 12);
    // authTagLength pinned on both sides: without it Node accepts *truncated* tags (a prefix of the
    // real tag verifies fine), which would lower the cost of forging a sealed value.
    const cipher = createCipheriv("aes-256-gcm", this.encKey, iv, { authTagLength: TAG_BYTES });
    const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return `v1.${iv.toString("base64url")}.${ct.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}`;
  }

  decrypt(sealed: string): string {
    if (!sealed.startsWith("v1.")) return sealed; // legacy/plain value
    const [, ivB64, ctB64, tagB64] = sealed.split(".");
    const decipher = createDecipheriv("aes-256-gcm", this.encKey, Buffer.from(ivB64, "base64url"), {
      authTagLength: TAG_BYTES,
    });
    const tag = Buffer.from(tagB64, "base64url");
    if (tag.length !== TAG_BYTES) throw new FieldCipherError("sealed value has an invalid auth tag");
    decipher.setAuthTag(tag);
    try {
      return Buffer.concat([decipher.update(Buffer.from(ctB64, "base64url")), decipher.final()]).toString(
        "utf8",
      );
    } catch {
      throw new FieldCipherError("sealed value cannot be opened with this key");
    }
  }

  /** True when the stored value is sealed (so callers can avoid decrypting plaintext legacy rows). */
  static isSealed(value: string | null | undefined): value is string {
    return !!value && value.startsWith("v1.");
  }
}

/** Convenience helper for optional columns. */
export const encryptOptional = (cipher: FieldCipher, value: string | null | undefined) =>
  value ? cipher.encrypt(value) : value;
export const decryptOptional = (cipher: FieldCipher, value: string | null | undefined) =>
  value ? cipher.decrypt(value) : value;

/** Generates a fresh base64 key of `bytes` random bytes (for env templates and tests). */
export const randomBase64Key = (bytes = 32): string => randomBytes(bytes).toString("base64");
