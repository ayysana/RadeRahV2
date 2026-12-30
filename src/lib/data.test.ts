import { describe, expect, it } from "vitest";
import { fa, jDate, money, num, toJalali } from "./data";

describe("Persian number & date helpers (approved design utilities)", () => {
  it("converts digits to Persian and commas to Persian thousands separators", () => {
    expect(fa("0912-123")).toBe("۰۹۱۲-۱۲۳");
    expect(num(1234567)).toBe("۱٬۲۳۴٬۵۶۷");
    expect(money(50000)).toBe("۵۰٬۰۰۰ تومان");
  });

  it("converts Gregorian dates to Jalali", () => {
    expect(toJalali(2026, 3, 21)).toEqual([1405, 1, 1]);
    expect(toJalali(2025, 12, 30)).toEqual([1404, 10, 9]);
    expect(jDate(new Date(2026, 2, 21).getTime())).toBe("۱ فروردین ۱۴۰۵");
  });
});
