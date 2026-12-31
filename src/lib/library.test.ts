import { describe, expect, it } from "vitest";
import { fileSizeLabel } from "./library";

describe("file sizes of the learning files (content update 2026-12-31)", () => {
  it("use the unit that fits — a 250 KB package is no longer «۰ مگابایت»", () => {
    expect(fileSizeLabel(288_936)).toBe("۲۸۲.۲ کیلوبایت");
    expect(fileSizeLabel(370_975)).toBe("۳۶۲.۳ کیلوبایت");
    expect(fileSizeLabel(1024)).toBe("۱ کیلوبایت");
    expect(fileSizeLabel(2.5 * 1024 * 1024)).toBe("۲.۵ مگابایت");
    expect(fileSizeLabel(512)).toBe("۵۱۲ بایت");
    expect(fileSizeLabel(0)).toBeUndefined();
    expect(fileSizeLabel(-1)).toBeUndefined();
  });
});
