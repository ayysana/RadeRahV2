import argon2 from "argon2";
import { randomBytes } from "node:crypto";

/**
 * argon2id parameters (OWASP recommended minimum: m=19456 KiB, t=2, p=1). Stored hashes carry their
 * own parameters, so they can be raised later without invalidating existing passwords.
 */
export const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
} as const;

export const hashPassword = (password: string): Promise<string> => argon2.hash(password, ARGON2_OPTIONS);

/** Verifies a password against a stored argon2 hash; malformed hashes count as "no match". */
export const verifyPassword = async (hash: string | null | undefined, password: string): Promise<boolean> => {
  if (!hash) return false;
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
};

/** Hash of a random throwaway value: verifying against it costs the same CPU time as a real user
 *  lookup, so "unknown e-mail" and "wrong password" are indistinguishable by timing. */
export const dummyHash = (): Promise<string> => argon2.hash(randomBytes(16).toString("hex"), ARGON2_OPTIONS);
