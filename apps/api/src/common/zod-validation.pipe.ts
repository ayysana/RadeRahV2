import { type PipeTransform } from "@nestjs/common";
import type { z } from "zod";
import { ApiErrorCode } from "@raderah/shared";
import { ApiError } from "./errors.js";

/** Options shared by every validated endpoint. */
/**
 * Validates request parts against a zod schema. On failure → ApiError(VALIDATION_FAILED, 400)
 * with a per-field `details` map: { field: "message" }.
 */
export class ZodValidationPipe<T extends z.ZodTypeAny> implements PipeTransform {
  constructor(private readonly schema?: T) {}

  transform(value: unknown): z.infer<T> {
    // registered globally via APP_PIPE without a schema → plain pass-through (routes bind their own)
    if (!this.schema) return value as z.infer<T>;
    const result = this.schema.safeParse(value);
    if (result.success) return result.data as z.infer<T>;
    const details: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.map(String).join(".") || "_";
      if (!details[key]) details[key] = issue.message;
    }
    throw new ApiError(ApiErrorCode.VALIDATION_FAILED, "ورودی نامعتبر است.", { details });
  }
}

export const zodPipe = <T extends z.ZodTypeAny>(schema: T) => new ZodValidationPipe(schema);
