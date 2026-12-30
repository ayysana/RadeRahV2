import { Inject, Injectable } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { hmacSha256 } from "../common/index.js";
import { MfaCipher, generateTotpSecret, otpauthUri, verifyTotp } from "../crypto/index.js";
import { AppConfigService } from "../config/index.js";
import { PrismaService } from "../prisma/index.js";
import type { User } from "../generated/prisma/client.js";

/** Alphabet without look-alike characters (no 0/O, 1/I/L): 31 symbols. */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const RECOVERY_PART_LENGTH = 5;
export const RECOVERY_CODE_COUNT = 10;

const randomRecoveryPart = (): string => {
  let out = "";
  while (out.length < RECOVERY_PART_LENGTH) {
    for (const b of randomBytes(RECOVERY_PART_LENGTH)) {
      if (b < 248) out += RECOVERY_ALPHABET[b % 31]; // rejection sampling keeps the distribution uniform
      if (out.length === RECOVERY_PART_LENGTH) break;
    }
  }
  return out;
};

export interface RecoveryCode {
  /** shown once to the user: XXXXX-XXXXX */
  display: string;
  /** what is hashed: uppercase alphanumerics without the separator */
  normalized: string;
}

export const generateRecoveryCodes = (): RecoveryCode[] =>
  Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const display = `${randomRecoveryPart()}-${randomRecoveryPart()}`;
    return { display, normalized: display.replace("-", "") };
  });

/** User input → canonical form (Persian digits, case and separators are tolerated). */
export const normalizeRecoveryCode = (raw: string): string =>
  raw
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

/**
 * TOTP second factor (RFC 6238, every authenticator app supports it) with replay protection, plus
 * one-time recovery codes. Secrets live in the database only sealed under MFA_ENCRYPTION_KEY.
 */
@Injectable()
export class MfaService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MfaCipher) private readonly cipher: MfaCipher,
    @Inject(AppConfigService) private readonly config: Pick<AppConfigService, "env">,
  ) {}

  /**
   * Recovery codes are stored keyed (HMAC under OTP_HMAC_SECRET, bound to the user) so a database
   * leak alone cannot be brute-forced into a usable second factor.
   */
  private recoveryHash(userId: string, normalized: string): string {
    return hmacSha256(this.config.env.OTP_HMAC_SECRET, `recovery|${userId}|${normalized}`);
  }

  /** Generates a new secret for enrollment (kept pending until confirmed with a valid code). */
  async issuePendingSecret(
    user: Pick<User, "id" | "email" | "fullName">,
  ): Promise<{ secret: string; otpauthUri: string }> {
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: { mfaPendingSecretEnc: this.cipher.seal(secret) },
    });
    return { secret, otpauthUri: otpauthUri("RadeRah", user.email ?? user.fullName, secret) };
  }

  /** Confirms enrollment with a valid code for the pending secret and issues 10 recovery codes. */
  async confirmEnrollment(
    userId: string,
    code: string,
  ): Promise<{ user: User; recoveryCodes: string[] } | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaPendingSecretEnc || user.mfaEnabled) return null;
    const counter = verifyTotp(this.cipher.open(user.mfaPendingSecretEnc), code);
    if (counter === null) return null;
    const codes = generateRecoveryCodes();
    return this.prisma.transaction(async (tx) => {
      const r = await tx.user.updateMany({
        where: { id: userId, mfaPendingSecretEnc: user.mfaPendingSecretEnc, mfaEnabled: false },
        data: {
          mfaSecretEnc: user.mfaPendingSecretEnc,
          mfaPendingSecretEnc: null,
          mfaEnabled: true,
          mfaLastCounter: counter,
        },
      });
      if (r.count !== 1) return null;
      await tx.mfaRecoveryCode.createMany({
        data: codes.map((c) => ({ userId, codeHash: this.recoveryHash(userId, c.normalized) })),
      });
      return {
        user: await tx.user.findUniqueOrThrow({ where: { id: userId } }),
        recoveryCodes: codes.map((c) => c.display),
      };
    });
  }

  /** Verifies a TOTP for sign-in; codes for already-used time steps are rejected (replay protection). */
  async verifyLoginCode(userId: string, code: string): Promise<User | null> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaEnabled || !user.mfaSecretEnc) return null;
    const counter = verifyTotp(this.cipher.open(user.mfaSecretEnc), code);
    if (counter === null || counter <= user.mfaLastCounter) return null;
    // compare-and-set: two requests presenting the same code → only the first one succeeds
    const r = await this.prisma.user.updateMany({
      where: { id: userId, mfaLastCounter: user.mfaLastCounter },
      data: { mfaLastCounter: counter },
    });
    return r.count === 1 ? await this.prisma.user.findUniqueOrThrow({ where: { id: userId } }) : null;
  }

  /** Consumes a recovery code (single use, atomic). */
  async consumeRecoveryCode(userId: string, rawCode: string): Promise<boolean> {
    const normalized = normalizeRecoveryCode(rawCode);
    if (!normalized) return false;
    const r = await this.prisma.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: this.recoveryHash(userId, normalized), usedAt: null },
      data: { usedAt: new Date() },
    });
    return r.count === 1;
  }

  recoveryCodesLeft(userId: string): Promise<number> {
    return this.prisma.mfaRecoveryCode.count({ where: { userId, usedAt: null } });
  }
}
