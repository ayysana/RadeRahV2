/**
 * REFERENCE EDUCATIONAL FILES — the four real learning packages delivered by the platform owner
 * (2026-12-31), bundled byte-for-byte under `educational-files/` and stored through the platform's
 * own storage service (the same object storage as every staff upload), so downloads go through the
 * regular access-controlled `/files/:id/download` route.
 *
 * Each package is a self-contained article: an offline `index.html` page, the Markdown source
 * (`article.md`), the cover/photo illustrations and the list of Persian sources. Titles and
 * descriptions come from each package's own `metadata.json`. The bytes are never altered: the
 * sha256 below is verified before anything is stored.
 *
 * The seed inserts each row once (by id) and never overwrites it — staff edits in the admin panel win.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export interface ReferenceFile {
  /** ≤ 26 characters (the `files.id` column) */
  id: string;
  title: string;
  description: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
}

/** the learning-files category shown on the site (one of the web app's FILE_CATS) */
export const REFERENCE_FILE_CATEGORY = "خودرو";
export const REFERENCE_FILE_FORMAT = "ZIP";
export const REFERENCE_FILE_MIME = "application/zip";

export const REFERENCE_FILES: ReferenceFile[] = [
  {
    id: "ref-starter-no-crank",
    title: "چرا برق پشت آمپر می‌آید ولی ماشین استارت نمی‌خورد؟",
    description:
      "بستهٔ مقالهٔ آموزشی: صفحهٔ HTML آفلاین، متن Markdown، تصاویر و فهرست منابع. عیب‌یابی روشن‌نشدن خودرو از روی صدای استارت و تغییر نور چراغ‌های پشت آمپر؛ چه چیزی را می‌توان نتیجه گرفت و چه چیزی هنوز بررسی می‌خواهد.",
    fileName: "RR-01-starter.zip",
    sha256: "e14c1f6e96d0d38feb1c4ef04862f9b244df166752814f77c4cd3d2dba7a2451",
    sizeBytes: 288936,
  },
  {
    id: "ref-clutch-slip",
    title: "چرا دور موتور بالا می‌رود ولی ماشین شتاب نمی‌گیرد؟",
    description:
      "بستهٔ مقالهٔ آموزشی: صفحهٔ HTML آفلاین، متن Markdown، تصاویر و فهرست منابع. لغزش کلاچ و تفاوت آن با گیربکس CVT و هرزگردی چرخ‌ها؛ نسبت سرعت و دور موتور در دندهٔ ثابت و آنچه باید به تعمیرکار گزارش کرد.",
    fileName: "RR-02-clutch.zip",
    sha256: "83507009154237c90cda5ccfe852b5d1aff761c218f3faf5177ced651e7516c9",
    sizeBytes: 253484,
  },
  {
    id: "ref-torque-vs-power",
    title: "تفاوت گشتاور و اسب بخار؛ چرا معکوس کشیدن می‌تواند شتاب را بیشتر کند؟",
    description:
      "بستهٔ مقالهٔ آموزشی: صفحهٔ HTML آفلاین، متن Markdown، تصاویر و فهرست منابع. تفاوت گشتاور و اسب بخار، نقش نسبت دنده در نیروی چرخ‌ها و محاسبهٔ شتاب طولی خودرو با مثال‌های عددی.",
    fileName: "RR-03-torque.zip",
    sha256: "a1a481fbc6d430be4f5531e4a1b544e648bc120fe3666716755008a84b59653a",
    sizeBytes: 252934,
  },
  {
    id: "ref-why-12-volts",
    title: "چرا برق خودرو ۱۲ ولت است، نه ۲۲۰ ولت؟",
    description:
      "بستهٔ مقالهٔ آموزشی: صفحهٔ HTML آفلاین، متن Markdown، تصاویر و فهرست منابع. تاریخچهٔ سیستم شارژ خودرو، رابطهٔ ولتاژ، جریان و تلفات سیم، شبکهٔ ۴۸ ولتی و ولتاژ واقعی باتری ۱۲ ولتی.",
    fileName: "RR-04-12v.zip",
    sha256: "79ee6eca983f4600477e0c7157f9c65708f966e560157755c4aeee7c374a4e87",
    sizeBytes: 370975,
  },
];

/**
 * Where the bundled packages live: next to this module (`prisma/seed/educational-files/`, as the
 * Docker tools image and `npm run db:seed` run it). The compiled copy under `dist/` has no binary
 * assets (tsc copies nothing), so when this file runs from `dist/prisma/seed/` the source tree is used.
 */
const moduleDir = fileURLToPath(new URL(".", import.meta.url));
const FILES_DIR =
  [moduleDir, `${moduleDir.replace(/[\\/]dist[\\/]/, "/")}`]
    .map((d) => new URL("educational-files/", `file://${d}`))
    .find((u) => existsSync(u)) ?? new URL("./educational-files/", import.meta.url);

/** the bundled bytes of a reference file, verified against its registered sha256 and size */
export const readReferenceFile = async (ref: ReferenceFile): Promise<Uint8Array> => {
  const body = new Uint8Array(await readFile(new URL(ref.fileName, FILES_DIR)));
  const digest = createHash("sha256").update(body).digest("hex");
  if (digest !== ref.sha256 || body.length !== ref.sizeBytes) {
    throw new Error(`educational file ${ref.fileName} does not match its registered sha256/size`);
  }
  return body;
};
