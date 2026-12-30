/**
 * Learner journeys through the real UI: phone-OTP sign-up, welcome bonus and notifications, a
 * wallet purchase with access to the lessons, a review, a gateway top-up through the fake bank
 * page (callback → verification → settlement → invoice), and the public contact form.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";
import { STUDENT_STATE, fa, openStudent, setupState, signUpStudent } from "./helpers";

test.describe.configure({ mode: "serial" });

/** every journey must stay free of runtime errors and of unsafe links */
function watch(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return () => errors;
}

async function expectClean(page: Page, errors: () => string[]): Promise<void> {
  expect(errors(), "no uncaught page errors").toEqual([]);
  const unsafe = await page.$$eval("a", (as) =>
    as
      .map((a) => (a.getAttribute("href") ?? "").trim().toLowerCase())
      .filter((h) => /^(javascript|data|vbscript):/.test(h)),
  );
  expect(unsafe, "no script-scheme links").toEqual([]);
}

test.describe("student", () => {
  test("signs up with a phone OTP, receives the welcome bonus and reads its notification", async ({
    page,
  }) => {
    const errors = watch(page);
    await signUpStudent(page);
    await page.context().storageState({ path: STUDENT_STATE });

    // the dashboard shows the bonus; the header bell counts one unread notification
    await expect(page.getByText(fa(50_000)).first()).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("داشبورد");
    await expect(page.getByRole("link", { name: /۱ اعلان خوانده‌نشده/ })).toBeVisible();
    await page.getByRole("link", { name: /۱ اعلان خوانده‌نشده/ }).click();
    await expect(page).toHaveURL(/#\/notifications/);
    await expect(page.getByRole("heading", { name: "اعلان‌ها" })).toBeVisible();
    const welcome = page.getByRole("heading", { name: "هدیهٔ خوش‌آمدگویی به کیف پول اضافه شد" });
    await expect(welcome).toBeVisible();
    await expect(page.getByRole("button", { name: /خوانده‌نشده \(۱\)/ })).toBeVisible();

    // opening the announcement marks it read and takes the learner to its link
    await page.getByRole("button", { name: "باز کردن" }).first().click();
    await expect(page).toHaveURL(/#\/dashboard/);
    await expect(page.getByRole("link", { name: "اعلان‌ها", exact: true })).toBeVisible();
    await expectClean(page, errors);
  });
});

// the session saved by the sign-up journey (session + CSRF cookies): no second OTP round-trip
test.describe("signed-in student", () => {
  test.use({ storageState: STUDENT_STATE });
  test("buys a course with the wallet, gets the lessons and leaves a review for moderation", async ({
    page,
  }) => {
    const errors = watch(page);
    await openStudent(page);
    const { course } = setupState();

    await page.goto(`/#/courses/elec/auto/${course}`);
    await page.getByRole("button", { name: /پرداخت و ثبت‌نام/ }).click();
    await expect(page).toHaveURL(/#\/checkout/);
    await expect(page.getByRole("button", { name: "پرداخت با کیف پول", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "پرداخت با کیف پول", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#\\/courses\\/elec\\/auto\\/${course}\\/watch|#\\/dashboard`), {
      timeout: 20_000,
    });

    // the lesson page is reachable for the enrolled learner and the course shows as theirs
    await page.goto(`/#/courses/elec/auto/${course}/watch`);
    await expect(page.getByText(/درس‌ها|فصل/).first()).toBeVisible({ timeout: 20_000 });
    await page.goto("/#/dashboard");
    await expect(page.getByText(fa(30_000)).first()).toBeVisible(); // 50 000 − 20 000

    // a review goes to moderation (pending until staff decide)
    await page.goto(`/#/courses/elec/auto/${course}`);
    await page.getByRole("button", { name: "4 ستاره" }).click();
    await page
      .getByPlaceholder("کیفیت تدریس، محتوا و پشتیبانی را چطور دیدی؟")
      .fill("دورهٔ آزمون خودکار: محتوا و چیدمان عالی بود.");
    await page.getByRole("button", { name: "ثبت نظر و امتیاز" }).click();
    await expect(page.getByText(/نظر تو ثبت شد/)).toBeVisible();
    await expect(page.getByText("در انتظار تأیید مدیریت است.")).toBeVisible();
    await expectClean(page, errors);
  });

  test("tops up through the fake bank page: verified payment, wallet credit, invoice and notification", async ({
    page,
  }) => {
    const errors = watch(page);
    await openStudent(page);
    const amount = 20_000;

    await page.goto("/#/dashboard");
    await page
      .getByRole("button", { name: /شارژ کیف پول/ })
      .first()
      .click();
    await page.getByPlaceholder("مثلاً 750000").fill(String(amount));
    await page.getByRole("button", { name: /پرداخت امن/ }).click();
    await expect(page).toHaveURL(/#\/pay\/fake\?/, { timeout: 20_000 });

    // the "bank page" says it is a test gateway and never moves real money
    await expect(page.getByText(/آزمایش|تست|ساند باکس|سندباکس|Sandbox/i).first()).toBeVisible();
    await page.getByRole("link", { name: /پرداخت موفق/ }).click();
    await expect(page).toHaveURL(/#\/pay\/result/, { timeout: 30_000 });
    await expect(page.getByText("پرداختت تأیید شد")).toBeVisible({ timeout: 20_000 });

    // the balance reflects the verified payment; an invoice exists; the bell counted it
    await page.goto("/#/dashboard");
    await expect(page.getByText(fa(30_000 + amount)).first()).toBeVisible();
    await page.goto("/#/me/invoices");
    await expect(page.getByText("افزایش اعتبار کیف پول · صورتحساب شمارهٔ " + fa(1))).toBeVisible();
    await page.goto("/#/notifications");
    await expect(page.getByRole("heading", { name: "کیف پول شما شارژ شد" })).toBeVisible();
    await expect(page.getByText(fa(amount))).toBeVisible();
    await expectClean(page, errors);
  });

  test("sends a message through the public contact form", async ({ page }) => {
    const errors = watch(page);
    await openStudent(page);
    await page.goto("/#/contact");
    await page.getByPlaceholder("مثلاً نگار موسوی").fill("دانش‌آموز آزمون خودکار");
    await page.getByPlaceholder("you@email.com").fill("e2e.student@example.com");
    await page.getByPlaceholder("مثلاً سؤال دربارهٔ دوره‌های تخصصی خودرو").fill("سؤال دربارهٔ فایل‌های دوره");
    await page.getByPlaceholder("هرچه می‌خواهی بگو…").fill("سلام، فایل تمرین این دوره کی منتشر می‌شود؟");
    await page.getByRole("button", { name: "ارسال پیام" }).click();
    await expect(page.getByText(/پیام رسید/)).toBeVisible();
    await expectClean(page, errors);
  });
});

test.describe("anonymous visitor", () => {
  test("anonymous visitors and strangers get the public pages only", async ({ page }) => {
    const errors = watch(page);
    await page.goto("/#/");
    await expect(page.getByText("رَدِ راه").first()).toBeVisible();
    await expect(page.getByRole("link", { name: "ورود", exact: true })).toBeVisible();
    // protected pages redirect to the sign-in page
    await page.goto("/#/dashboard");
    await expect(page).toHaveURL(/#\/login/);
    await page.goto("/#/admin");
    await expect(page).toHaveURL(/#\/staff\/login/);
    await expectClean(page, errors);
  });
});
