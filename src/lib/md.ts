/* ================= رَدِ راه — تجزیه‌گر امن Markdown مقالات =================
   زیرمجموعهٔ مشخص و کنترل‌شده‌ای از Markdown را به «بلوک‌های ساخت‌یافته» تبدیل می‌کند؛
   خروجی هرگز HTML خام نیست و کامپوننت React آن را render می‌کند (بدون dangerouslySetInnerHTML).

   عناصر پشتیبانی‌شده:
   - عنوان‌های ## و ###
   - پاراگراف با **پررنگ**، [متن](نشانی) و `کد درون‌خطی`
   - نقل‌قول با > ، فهرست با - و 1. ، جدول با | |
   - بلوک کد با ```
   - بلوک <figure> با <img> (src / srcset / width / height / alt) و <figcaption> شامل <a> و <br/>
   - نشانه‌گذار \[ابزار تعاملی در نسخهٔ HTML\] برای درج ویجت (به‌صورت بلوک widget)
   - کادرهای «::: فرمول» و «::: نکته» … «:::» */

/* ---------- بلوک‌ها ---------- */
export interface FigureImg {
  src: string;
  srcset?: { url: string; w: string }[];
  width?: number;
  height?: number;
  alt?: string;
}

/* یک خط زیرنویس؛ هر بخش یا متن ساده است یا پیوند */
export type CapSeg = { text: string } | { link: { text: string; url: string } };

export type Block =
  | { t: "h2"; id: string; text: string }
  | { t: "h3"; id: string; text: string }
  | { t: "p"; text: string }
  | { t: "quote"; text: string }
  | { t: "ul"; items: string[] }
  | { t: "ol"; items: string[] }
  | { t: "callout"; kind: string; text: string }
  | { t: "fig"; img: FigureImg; caption: CapSeg[][] }
  | { t: "widget"; marker: string }
  | { t: "code"; text: string }
  | { t: "table"; head: string[]; rows: string[][] };

/* ---------- ساخت شناسهٔ لنگر عنوان‌ها ---------- */
export const slugify = (s: string): string =>
  s
    .trim()
    .replace(/[\u200c\u200f\u200e]/g, "") /* نیم‌فاصله و کاراکترهای جهت */
    .replace(/[؟!،؛:.«»"'()\[\]()…—–\-]/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase();

/* ---------- تجزیهٔ ویژگی‌های <img> ---------- */
function parseImg(tag: string): FigureImg | null {
  const attrs: Record<string, string> = {};
  const re = /(\w+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) attrs[m[1]] = m[2];
  if (!attrs.src) return null;
  const img: FigureImg = { src: attrs.src, alt: attrs.alt ?? "" };
  if (attrs.srcset) {
    img.srcset = attrs.srcset
      .split(",")
      .map((part) => part.trim().split(/\s+/))
      .filter((p) => p.length === 2)
      .map(([url, w]) => ({ url, w }));
  }
  const w = Number(attrs.width), h = Number(attrs.height);
  if (w > 0) img.width = w;
  if (h > 0) img.height = h;
  return img;
}

/* ---------- تجزیهٔ زیرنویس شکل (متن + <a> + <br/>) ---------- */
export function parseCaption(html: string): CapSeg[][] {
  return html
    .split(/<br\s*\/?>/i)
    .map((line) =>
      line
        .split(/(<a\s[^>]*>.*?<\/a>)/gi)
        .filter((seg) => seg.trim() !== "")
        .map((seg): CapSeg => {
          const am = seg.match(/<a\s[^>]*href\s*=\s*"([^"]*)"[^>]*>(.*?)<\/a>/i);
          if (am) {
            const text = am[2].replace(/<[^>]+>/g, "").trim();
            return { link: { text, url: am[1].trim() } };
          }
          return { text: seg.replace(/<[^>]+>/g, "").trim() };
        })
        .filter((seg): seg is CapSeg => ("text" in seg ? seg.text !== "" : true)),
    )
    .filter((line) => line.length > 0);
}

/* ---------- تجزیهٔ بلوک <figure> ---------- */
function parseFigure(raw: string): Block | null {
  const im = raw.match(/<img\s[^>]*>/i);
  if (!im) return null;
  const img = parseImg(im[0]);
  if (!img) return null;
  const cm = raw.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i);
  return { t: "fig", img, caption: cm ? parseCaption(cm[1]) : [] };
}

/* ---------- تجزیهٔ متن کامل ---------- */
export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  const paras: string[] = [];

  const flushPara = () => {
    const text = paras.join(" ").trim();
    if (text) blocks.push({ t: "p", text });
    paras.length = 0;
  };

  while (i < lines.length) {
    const line = lines[i];

    /* بلوک خالی */
    if (!line.trim()) { flushPara(); i++; continue; }

    /* بلوک <figure> — تا برچسب پایانی ادامه دارد */
    if (line.trim().startsWith("<figure")) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length) {
        buf.push(lines[i]);
        if (/<\/figure>\s*$/.test(lines[i])) break;
        i++;
      }
      const fig = parseFigure(buf.join("\n"));
      if (fig) blocks.push(fig);
      i++;
      continue;
    }

    /* نشانه‌گذار ویجت: \[متن\] در یک خط مستقل */
    const wm = line.trim().match(/^\\\[(.+?)\\\]$/);
    if (wm) {
      flushPara();
      blocks.push({ t: "widget", marker: wm[1].trim() });
      i++;
      continue;
    }

    /* کادر ::: */
    if (line.trim().startsWith(":::")) {
      flushPara();
      const kind = line.trim().replace(/^:::\s*/, "").trim() || "نکته";
      i++;
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim() !== ":::") {
        buf.push(lines[i]);
        i++;
      }
      i++; /* از ::: پایانی عبور کن */
      blocks.push({ t: "callout", kind, text: buf.join(" ").trim() });
      continue;
    }

    /* بلوک کد */
    if (line.trim().startsWith("```")) {
      flushPara();
      i++;
      const buf: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ t: "code", text: buf.join("\n") });
      continue;
    }

    /* عنوان‌ها */
    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      flushPara();
      const text = h2[1].trim();
      blocks.push({ t: "h2", id: slugify(text), text });
      i++;
      continue;
    }
    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      flushPara();
      const text = h3[1].trim();
      blocks.push({ t: "h3", id: slugify(text), text });
      i++;
      continue;
    }

    /* نقل‌قول */
    if (line.trim().startsWith(">")) {
      flushPara();
      const buf: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        buf.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({ t: "quote", text: buf.join(" ").trim() });
      continue;
    }

    /* فهرست‌ها */
    if (/^[-*]\s+/.test(line.trim())) {
      flushPara();
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push({ t: "ul", items });
      continue;
    }
    if (/^\d+[.)]\s+/.test(line.trim())) {
      flushPara();
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i++;
      }
      blocks.push({ t: "ol", items });
      continue;
    }

    /* جدول */
    if (line.trim().startsWith("|")) {
      flushPara();
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(
          lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim()),
        );
        i++;
      }
      /* ردیف جداکنندهٔ |---|---| را حذف کن */
      const real = rows.filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c)));
      if (real.length >= 2) {
        blocks.push({ t: "table", head: real[0], rows: real.slice(1) });
      } else if (real.length === 1) {
        blocks.push({ t: "p", text: real[0].join(" ") });
      }
      continue;
    }

    /* پاراگراف — خطوط پشت‌سرهم جمع می‌شوند */
    paras.push(line.trim());
    i++;
  }
  flushPara();
  return blocks;
}

/* ---------- فهرست عناوین (برای «در این مقاله») ---------- */
export const extractToc = (md: string): { id: string; text: string }[] =>
  parseBlocks(md)
    .filter((b): b is Extract<Block, { t: "h2" }> => b.t === "h2")
    .map((b) => ({ id: b.id, text: b.text }));

/* ---------- شمارش واژه‌ها برای زمان مطالعه ---------- */
export const countWords = (md: string): number => {
  const text = parseBlocks(md)
    .map((b) => {
      if (b.t === "p" || b.t === "quote" || b.t === "callout") return b.text;
      if (b.t === "ul" || b.t === "ol") return b.items.join(" ");
      return "";
    })
    .join(" ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*`>]/g, "");
  return text.trim().split(/\s+/).filter(Boolean).length;
};
