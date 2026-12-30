/**
 * Staff journeys: the invitation → password → TOTP enrolment → admin panel, staff sign-in with
 * password + TOTP, moderation (reviews), the contact inbox, and a broadcast that the learner
 * then sees. The TOTP codes are computed from the secret the enrolment page shows.
 */
import type { Page } from "@playwright/test";
import { expect, test, withoutGoogleFonts } from "./helpers";
import { STUDENT_STATE, STAFF_STATE, fa, saveState, setupState, totp } from "./helpers";

test.describe.configure({ mode: "serial" });

const PASSWORD = "E2E-Staff-Password-42";
const BROADCAST = {
  title: "اطلاعیهٔ آزمون خودکار",
  body: "این اطلاعیه از تست end-to-end ارسال شده است؛ نیازی به اقدام نیست.",
};

function watch(page: Page): () => string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return () => errors;
}

async function expectClean(page: Page, errors: () => string[]): Promise<void> {
  expect(errors(), "no uncaught page errors").toEqual([]);
}

test.describe("staff", () => {
  test("accepts the invitation, enrols TOTP and lands in the admin panel", async ({ page }) => {
    const errors = watch(page);
    const { inviteUrl } = setupState();
    await page.goto(inviteUrl);
    await page.getByPlaceholder("مثلاً سارا احمدی").fill("مدیر ارشد آزمون خودکار");
    await page.getByLabel("رمز عبور").fill(PASSWORD);
    await page.getByLabel("تکرار رمز").fill(PASSWORD);
    await page.getByRole("button", { name: /ادامه/ }).click();

    // the page shows the secret for manual entry: that is what the test's authenticator uses
    const secretEl = page.locator("code[dir='ltr']").first();
    await expect(secretEl).toBeVisible();
    const secret = (await secretEl.textContent())!.replace(/\s+/g, "");
    expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
    saveState({ totpSecret: secret });
    await page.getByPlaceholder("••••••").fill(totp(secret));
    await page.getByRole("button", { name: "تایید و فعال‌سازی" }).click();
    await expect(page.getByRole("heading", { name: "کدهای بازیابی" })).toBeVisible();
    // recovery codes are shown once
    await expect(page.locator("text=/[A-Z0-9]{5}-[A-Z0-9]{5}/").first()).toBeVisible();
    // the way forward only opens once the codes are acknowledged as saved
    await expect(page.getByRole("button", { name: "ورود به پنل" })).toBeDisabled();
    await page.getByRole("checkbox", { name: /کدها را در جای امن/ }).check();
    await page.getByRole("button", { name: "ورود به پنل" }).click();
    await expect(page).toHaveURL(/#\/admin/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: /پنل مدیریت/ })).toBeVisible();
    await page.context().storageState({ path: STAFF_STATE });
    await expectClean(page, errors);
  });
});

// the staff session saved by the enrolment journey
test.describe("signed-in staff", () => {
  test.use({ storageState: STAFF_STATE });
  test("the admin panel moderates the review, triages the contact message and broadcasts an announcement", async ({
    page,
  }) => {
    const errors = watch(page);
    await page.goto("/#/admin");
    await expect(page.getByRole("heading", { name: /پنل مدیریت/ })).toBeVisible();

    // reviews: the learner's review is pending until approved
    await page.getByRole("button", { name: /^نظرات/ }).click(); // the nav tab (its badge adds a count)
    await expect(page.getByText("دورهٔ آزمون خودکار: محتوا و چیدمان عالی بود.")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "تأیید و انتشار" }).first().click();
    await expect(page.getByText("نظر تأیید و منتشر شد.")).toBeVisible();

    // inbox: the public form's message, then marked read
    await page.getByRole("button", { name: /^پیام‌ها/ }).click(); // the nav tab (its badge adds a count)
    await expect(page.getByText("سؤال دربارهٔ فایل‌های دوره").first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "سؤال دربارهٔ فایل‌های دوره" }).first().click();
    await expect(page.getByText("سلام، فایل تمرین این دوره کی منتشر می‌شود؟")).toBeVisible();
    const message = page.locator("article").filter({ hasText: "سؤال دربارهٔ فایل‌های دوره" });
    await message.getByRole("button", { name: "خواندم" }).click();
    await expect(message.getByText("خوانده‌شده", { exact: true })).toBeVisible();
    await message.getByRole("button", { name: "بایگانی", exact: true }).click();
    await expect(message.getByText("بایگانی", { exact: true })).toBeVisible();

    // broadcast to every active student (one learner exists)
    await page.getByRole("button", { name: /^اطلاعیه‌ها/ }).click(); // the nav tab (its badge adds a count)
    await page.getByLabel("عنوان").fill(BROADCAST.title);
    await page.getByLabel("متن").fill(BROADCAST.body);
    await page.getByLabel(/پیوند داخل سایت/).fill("/dashboard");
    await page.getByRole("button", { name: "ثبت اطلاعیه" }).click();
    await expect(page.getByText(`ثبت شد برای ${fa(1)} نفر.`)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(BROADCAST.title).first()).toBeVisible();
    await expectClean(page, errors);
  });

  test("the learner sees the broadcast and the review decision", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ storageState: STUDENT_STATE, baseURL });
    await withoutGoogleFonts(context);
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto("/#/notifications");
    await expect(page.getByRole("heading", { name: BROADCAST.title })).toBeVisible();
    await expect(page.getByText(BROADCAST.body)).toBeVisible();
    await expect(page.getByRole("heading", { name: "نظر شما تأیید شد" })).toBeVisible();
    await page.getByRole("button", { name: "باز کردن" }).first().click();
    await expect(page).toHaveURL(/#\/dashboard/);
    await expectClean(page, errors);
    await context.close();
  });

  test("the approved review is published on the course page", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ storageState: STUDENT_STATE, baseURL });
    await withoutGoogleFonts(context);
    const page = await context.newPage();
    const { course } = setupState();
    await page.goto(`/#/courses/elec/auto/${course}`);
    await expect(page.getByText("نظر شرکت‌کنندگان (۱)")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("دورهٔ آزمون خودکار: محتوا و چیدمان عالی بود.")).toBeVisible();
    await context.close();
  });
});

test.describe("staff sign-in", () => {
  test("staff sign-in needs the password and a valid TOTP; a wrong code is refused", async ({ page }) => {
    const errors = watch(page);
    const { staffEmail, totpSecret } = setupState();
    await page.goto("/#/staff/login");
    await page.getByPlaceholder("you@email.com").fill(staffEmail);
    await page.getByPlaceholder("••••••••").fill(PASSWORD);
    await page.getByRole("button", { name: "ادامه" }).click();
    await expect(page.getByPlaceholder("••••••")).toBeVisible();
    // a wrong code is rejected and does not sign anyone in
    await page.getByPlaceholder("••••••").fill("000000");
    await page.getByRole("button", { name: "ورود", exact: true }).click();
    await expect(page.getByText(/نادرست|اشتباه|نامعتبر/).first()).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/#\/admin/);
    // the next time step's code is valid (never a replay of the enrolment code) and opens the panel
    expect(totpSecret, "enrolled in the first test").toBeTruthy();
    await page.getByPlaceholder("••••••").fill(totp(totpSecret!, Math.floor(Date.now() / 1000 / 30) + 1));
    await page.getByRole("button", { name: "ورود", exact: true }).click();
    await expect(page).toHaveURL(/#\/admin/, { timeout: 20_000 });
    await expectClean(page, errors);
  });
});
