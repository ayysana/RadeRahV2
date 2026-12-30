import { Global, Module } from "@nestjs/common";
import { AppConfigService } from "../config/index.js";
import { FieldCipher } from "./field-cipher.js";

/** Seals TOTP secrets under the dedicated MFA key (never the PII key). */
export class MfaCipher {
  constructor(private readonly inner: FieldCipher) {}
  seal(plaintext: string): string {
    return this.inner.encrypt(plaintext);
  }
  open(sealed: string): string {
    return this.inner.decrypt(sealed);
  }
}

/** Provides the two field ciphers (PII: phone/e-mail — MFA: TOTP secrets) to the whole application. */
@Global()
@Module({
  providers: [
    {
      provide: FieldCipher,
      useFactory: (config: AppConfigService) => new FieldCipher(config.env.FIELD_ENCRYPTION_KEY),
      inject: [AppConfigService],
    },
    {
      provide: MfaCipher,
      useFactory: (config: AppConfigService) => new MfaCipher(new FieldCipher(config.env.MFA_ENCRYPTION_KEY)),
      inject: [AppConfigService],
    },
  ],
  exports: [FieldCipher, MfaCipher],
})
export class CryptoModule {}
