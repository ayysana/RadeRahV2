import { describe, expect, it } from "vitest";
import { countWords, parseBlocks, slugify } from "./md";

describe("safe Markdown parser (renders React, never raw HTML)", () => {
  it("parses headings, lists, callouts, figures and widgets", () => {
    const md = [
      "## چرا برق خودرو ۱۲ ولت است؟",
      "",
      "متن **پررنگ** و [پیوند](https://example.com).",
      "",
      "> نقل‌قول",
      "",
      "- مورد یک",
      "- مورد دو",
      "",
      "::: نکته",
      "هشدار مهم",
      ":::",
      "",
      "\\[ابزار تعاملی در نسخهٔ HTML\\]",
      "",
      "<figure><img src=\"/articles/x/a.webp\" alt=\"alt\" width=\"10\" height=\"5\"><figcaption>زیرنویس</figcaption></figure>",
    ].join("\n");
    const blocks = parseBlocks(md);
    expect(blocks.map((b) => b.t)).toEqual(["h2", "p", "quote", "ul", "callout", "widget", "fig"]);
    expect(blocks[0]).toMatchObject({ id: slugify("چرا برق خودرو ۱۲ ولت است؟"), text: "چرا برق خودرو ۱۲ ولت است؟" });
    expect(blocks[4]).toMatchObject({ kind: "نکته", text: "هشدار مهم" });
    expect(blocks[5]).toMatchObject({ marker: "ابزار تعاملی در نسخهٔ HTML" });
    expect(blocks[6]).toMatchObject({ img: { src: "/articles/x/a.webp", alt: "alt", width: 10, height: 5 } });
  });

  it("treats raw script tags as plain text, never as executable blocks", () => {
    const blocks = parseBlocks("<script>alert(1)</script>");
    expect(blocks).toEqual([{ t: "p", text: "<script>alert(1)</script>" }]);
  });

  it("counts words of prose only", () => {
    expect(countWords("## عنوان\n\nیک دو سه\n\n- چهار")).toBe(4); // headings/figures are not prose
  });
});
