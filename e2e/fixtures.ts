/**
 * Test fixture shared by every journey.
 *
 * The approved shell (index.html) loads Google Fonts with a render-blocking stylesheet. That is a
 * third-party dependency of the *browser*, not of the application: when the CDN is slow or
 * unreachable the page's `load` event never fires and a journey times out before anything is
 * asserted. The harness therefore answers those requests with an empty stylesheet — fonts fall
 * back to the system stack; the bundle, the API and every assertion run exactly as before.
 */
import { test as base, type BrowserContext } from "@playwright/test";

const GOOGLE_FONTS = /^https:\/\/fonts\.(googleapis|gstatic)\.com\//;

/** Answers Google Fonts requests with an empty stylesheet (see the file comment). */
export async function withoutGoogleFonts(context: BrowserContext): Promise<void> {
  await context.route(GOOGLE_FONTS, (route) =>
    route.fulfill({ status: 200, contentType: "text/css", body: "" }),
  );
}

/** Automatic for every test: applied to the default context before the test body runs. */
const fonts = async ({ context }: { context: BrowserContext }, use: () => Promise<void>) => {
  await withoutGoogleFonts(context);
  await use();
};

export const test = base.extend<{ fonts: void }>({
  fonts: [fonts, { auto: true }],
});

export { expect } from "@playwright/test";
