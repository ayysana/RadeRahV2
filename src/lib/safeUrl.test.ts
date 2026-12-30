import { describe, expect, it } from "vitest";
import { safeUrl } from "./safeUrl";

describe("safeUrl — the only schemes that may become href / window.open targets", () => {
  it("allows absolute http(s), in-app paths and mailto", () => {
    expect(safeUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeUrl("  http://example.com ")).toBe("http://example.com");
    expect(safeUrl("/dashboard")).toBe("/dashboard");
    expect(safeUrl("mailto:hello@raderah.ir")).toBe("mailto:hello@raderah.ir");
  });
  it("refuses script/data schemes, protocol-relative and backslash hosts, and empty values", () => {
    expect(safeUrl("javascript:fetch('/api/v1/admin/x')")).toBeUndefined();
    expect(safeUrl("JaVaScRiPt:alert(1)")).toBeUndefined();
    expect(safeUrl("data:text/html,<script>alert(1)</script>")).toBeUndefined();
    expect(safeUrl("vbscript:msgbox")).toBeUndefined();
    expect(safeUrl("//evil.example")).toBeUndefined();
    expect(safeUrl("/\\evil.example")).toBeUndefined();
    expect(safeUrl("javascript\t:alert(1)")).toBeUndefined();
    expect(safeUrl("/a b")).toBeUndefined();
    expect(safeUrl("")).toBeUndefined();
    expect(safeUrl(null)).toBeUndefined();
    expect(safeUrl(undefined)).toBeUndefined();
  });
});
