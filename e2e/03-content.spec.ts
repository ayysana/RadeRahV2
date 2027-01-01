/**
 * Content update (2026-12-31): the four educational packages download byte-for-byte through the
 * real UI and API; automotive topics and «معرفی رشته‌ها» are «به‌زودی»; the support e-mail replaced
 * the old address everywhere; and a Roomit link stored by staff reaches enrolled learners only —
 * never a public response. Runs after the student and staff journeys (their saved sessions).
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";
import { STUDENT_STATE, STAFF_STATE, setupState } from "./helpers";

/** the bundled packages and the sha256 registered in apps/api/prisma/seed/reference-files.ts */
const PACKAGES: Record<string, string> = {
  "RR-01-starter.zip": "e14c1f6e96d0d38feb1c4ef04862f9b244df166752814f77c4cd3d2dba7a2451",
  "RR-02-clutch.zip": "83507009154237c90cda5ccfe852b5d1aff761c218f3faf5177ced651e7516c9",
  "RR-03-torque.zip": "a1a481fbc6d430be4f5531e4a1b544e648bc120fe3666716755008a84b59653a",
  "RR-04-12v.zip": "79ee6eca983f4600477e0c7157f9c65708f966e560157755c4aeee7c374a4e87",
};
const LINK = "https://roomit.example/j/e2e-class";
const COURSE_TITLE = "آشنایی با کلیات سیستم برقی خودرو";

function watch(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return () => errors;
}

async function expectClean(page: Page, errors: () => string[]): Promise<void> {
  expect(errors(), "no uncaught page errors").toEqual([]);
}

test.describe("content update — anonymous visitor", () => {
  test("the four educational packages download byte-for-byte", async ({ page }) => {
    const errors = watch(page);
    await page.goto("/#/learn/files");
    const buttons = page.getByRole("link", { name: /دانلود/ });
    await expect(buttons).toHaveCount(4);
    await expect(page.getByText("۴ فایل در دسترس")).toBeVisible();
    for (const title of [
      "چرا برق پشت آمپر می‌آید ولی ماشین استارت نمی‌خورد؟",
      "چرا دور موتور بالا می‌رود ولی ماشین شتاب نمی‌گیرد؟",
      "تفاوت گشتاور و اسب بخار",
      "چرا برق خودرو ۱۲ ولت است، نه ۲۲۰ ولت؟",
    ]) {
      await expect(page.getByText(title).first()).toBeVisible();
    }
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      // re-resolved every time: the list re-renders after each download
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page
          .getByRole("link", { name: /دانلود/ })
          .nth(i)
          .click(),
      ]);
      const name = download.suggestedFilename()!;
      // (toHaveProperty would parse the dots of the file name as a property path)
      expect(Object.prototype.hasOwnProperty.call(PACKAGES, name), `bundled package ${name}`).toBe(true);
      const bytes = await readFile((await download.path())!);
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(PACKAGES[name!]);
      seen.add(name!);
    }
    expect(seen.size).toBe(4);
    // the category filter narrows to the same four packages
    await page.getByRole("button", { name: "خودرو", exact: true }).click();
    await expect(page.getByRole("link", { name: /دانلود/ })).toHaveCount(4);
    await expectClean(page, errors);
  });

  test("automotive topics, «معرفی رشته‌ها» and the extra branches show «به‌زودی»", async ({ page }) => {
    const errors = watch(page);
    await page.goto("/#/auto");
    await expect(page.getByText("حوزه‌های تخصصی آموزش خودرو")).toBeVisible();
    await expect(page.getByText(/زمان‌بندی شروع: به‌زودی/)).toHaveCount(9);
    await page.goto("/#/seminars");
    await expect(page.getByText("معرفی رشته‌ها").first()).toBeVisible();
    await expect(page.getByText("به‌زودی").first()).toBeVisible();
    await page.goto("/#/courses/elec");
    await expect(page.getByRole("link", { name: /سایر حوزه‌های مرتبط/ }).first()).toBeVisible();
    await page.goto("/#/courses/comp");
    await expect(page.getByRole("link", { name: /سایر حوزه‌های مرتبط/ }).first()).toBeVisible();
    await page.goto("/#/courses/elec/auto/car-electrical-system");
    await expect(page.getByText("مهندس رمضانی").first()).toBeVisible();
    await expect(page.getByText("کارشناس ارشد طراحی ایران‌خودرو").first()).toBeVisible();
    await expect(page.getByText("شرکت ایپکو ایران‌خودرو").first()).toBeVisible();
    await expect(page.getByText(/۴۰ ساعت/).first()).toBeVisible();
    // the start date and the class link were never provided → «به‌زودی» placeholders; a price is
    // only shown when one is stored (the e2e database prices this course) and never called "free"
    await expect(
      page.locator("li", { hasText: "زمان شروع و برنامهٔ جلسات" }).getByText("به‌زودی"),
    ).toBeVisible();
    await expect(page.getByText(/^[ ]*رایگان$/)).toHaveCount(0);
    await expectClean(page, errors);
  });

  test("the support e-mail replaced the old address everywhere", async ({ page }) => {
    await page.goto("/#/contact");
    await expect(page.getByRole("link", { name: "support@raderah.ir" }).first()).toBeVisible();
    await expect(page.getByText("hello@raderah.ir")).toHaveCount(0);
    await page.goto("/#/");
    await expect(page.getByRole("link", { name: "support@raderah.ir" }).first()).toBeVisible(); // the footer
  });
});

test.describe("Roomit classroom link — staff store it, the public never sees it", () => {
  test.use({ storageState: STAFF_STATE });

  test("saving a link in the admin panel keeps every public response free of it", async ({ page }) => {
    const errors = watch(page);
    const { course } = setupState();
    await page.goto("/#/admin");
    await page.getByRole("button", { name: /^دوره‌ها/ }).click();
    // the course row: the innermost rounded card that carries the course title (outer containers
    // match too and would open another course's editor)
    await page
      .locator("div.rounded-xl", { has: page.getByText(COURSE_TITLE, { exact: true }) })
      .last()
      .getByTitle("ویرایش")
      .click();
    const field = page.getByLabel(/لینک کلاس در رومیت/);
    await expect(field).toBeVisible();
    await field.fill(LINK);
    await page.getByRole("button", { name: "ذخیرهٔ دوره" }).click();
    await expect(page.getByText("دوره ذخیره شد.")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/لینک کلاس رومیت ثبت شده/)).toBeVisible();

    // the public catalog, the anonymous course page and search never carry the URL. Node's fetch has
    // no cookie jar by definition (page.request would send this staff session, which may see the link)
    for (const url of ["/api/v1/catalog", `/api/v1/courses/${course}`, "/api/v1/search?q=برقی"]) {
      const res = await fetch(`http://127.0.0.1:4000${url}`);
      expect(res.status).toBe(200);
      expect(await res.text()).not.toContain("roomit.example");
    }
    // the staff session itself does receive it (the editor needs it)…
    const staffView = await page.request.get(`/api/v1/courses/${course}`);
    expect((await staffView.json()).data.link).toBe(LINK);
    // …but is not enrolled, so the page offers no classroom button
    await page.goto(`/#/courses/elec/auto/${course}`);
    await expect(page.getByRole("link", { name: /ورود به کلاس/ })).toHaveCount(0);
    await expectClean(page, errors);
  });
});

test.describe("Roomit classroom link — the enrolled learner", () => {
  test.use({ storageState: STUDENT_STATE });

  test("the learner sees «ورود به کلاس» on the course page and the dashboard, and nowhere public", async ({
    page,
  }) => {
    const errors = watch(page);
    const { course } = setupState();
    await page.goto(`/#/courses/elec/auto/${course}`);
    const button = page.getByRole("link", { name: /ورود به کلاس در/ }); // «…در Roomit (رومیت)»
    await expect(button).toBeVisible({ timeout: 15_000 });
    expect(await button.getAttribute("href")).toBe(LINK);

    const api = await page.request.get(`/api/v1/courses/${course}/classroom`);
    expect(api.status()).toBe(200);
    expect((await api.json()).data).toMatchObject({
      courseId: course,
      url: LINK,
      platform: "Roomit (رومیت)",
    });

    await page.goto("/#/dashboard");
    await page
      .getByRole("button", { name: /^دوره‌های من/ })
      .first()
      .click(); // the dashboard's course tab
    await expect(page.getByRole("link", { name: "ورود به کلاس", exact: true }).first()).toBeVisible();
    expect(
      await page.getByRole("link", { name: "ورود به کلاس", exact: true }).first().getAttribute("href"),
    ).toBe(LINK);
    await expectClean(page, errors);
  });
});
