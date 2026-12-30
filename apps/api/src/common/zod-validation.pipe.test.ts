import { describe, expect, it } from "@jest/globals";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { ZodValidationPipe, zodPipe } from "./zod-validation.pipe.js";

const schema = z.object({
  phone: z.string().regex(/^09\d{9}$/, "شماره موبایل معتبر نیست"),
  code: z.string().length(6, "کد باید ۶ رقم باشد"),
});

describe("ZodValidationPipe", () => {
  it("returns parsed data for valid input (unknown keys stripped)", () => {
    const out = zodPipe(schema).transform({ phone: "09121112266", code: "123456", extra: "x" });
    expect(out).toEqual({ phone: "09121112266", code: "123456" });
  });

  it("throws ApiError 400 with a per-field details map", () => {
    let err: unknown;
    try {
      new ZodValidationPipe(schema).transform({ phone: "123", code: "12" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ApiError);
    const api = err as ApiError;
    expect(api.status).toBe(400);
    expect(api.code).toBe("VALIDATION_FAILED");
    expect(api.details).toEqual({ phone: "شماره موبایل معتبر نیست", code: "کد باید ۶ رقم باشد" });
  });
});
