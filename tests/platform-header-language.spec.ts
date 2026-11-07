import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { authCookieName, createSessionToken } from "@/lib/auth";

type TestUser = { id: string; role: string; language?: string };
type TestWebsite = { id: string; slug: string };
const superAdmin = (JSON.parse(readFileSync("data/users.json", "utf8")) as TestUser[])
  .find((candidate) => candidate.role === "super_admin");
if (!superAdmin) throw new Error("A super-admin fixture is required for platform language tests.");
const tenantWebsite = (JSON.parse(readFileSync("data/websites.json", "utf8")) as TestWebsite[])
  .find((website) => website.slug === "devstack");
if (!tenantWebsite) throw new Error("A tenant website fixture is required for language tests.");

const sessionToken = createSessionToken(superAdmin.id);

async function authenticate(page: Page) {
  await page.context().addCookies([{
    name: authCookieName,
    value: sessionToken,
    url: "http://localhost:3000",
    httpOnly: true,
    sameSite: "Lax",
  }]);
}

function captureLanguagePersistence(page: Page) {
  const writes: Array<{ locale?: string }> = [];
  void page.route("**/api/account/language", async (requestRoute) => {
    writes.push(requestRoute.request().postDataJSON() as { locale?: string });
    await requestRoute.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ locale: "hy" }),
    });
  });
  return { writes };
}

test("public Root header Language changes Root content language only", async ({ page, context }) => {
  let accountLanguageWrites = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/account/language")) accountLanguageWrites += 1;
  });

  await page.goto("/");
  await expect(page.getByRole("link", { name: "Log in to account" })).toBeVisible();
  const rootLanguage = page.locator('.header-builder-element--language select[aria-label="Website language"]:visible').first();
  await expect(rootLanguage).toBeVisible();
  await expect(page.locator('select[aria-label="Interface language"]:visible')).toHaveCount(0);
  await rootLanguage.selectOption("en");

  await expect.poll(() => page.evaluate(() => document.cookie)).toContain("website_content_language_root=en");
  expect(accountLanguageWrites).toBe(0);
  expect((await context.cookies("http://localhost:3000")).some((cookie) => cookie.name === "saas_locale")).toBe(false);
});

test("/app canonical header Language uses the existing interface locale and persistence", async ({ page, context }) => {
  await authenticate(page);
  const persistence = captureLanguagePersistence(page);

  await page.goto("/app");
  await expect(page.getByRole("button", { name: /signed in as/i })).toBeVisible();
  const language = page.locator('.header-builder-element--language select[aria-label="Interface language"]:visible');
  await expect(language).toHaveCount(1);
  await expect(page.locator(".saas-customer-shell .saas-shell-header-actions select")).toHaveCount(0);
  const nextLocale = await language.inputValue() === "hy" ? "en" : "hy";
  await language.selectOption(nextLocale);

  await expect.poll(() => persistence.writes).toEqual([{ locale: nextLocale }]);
  await expect(page.getByRole("heading", { name: nextLocale === "hy" ? "Իմ կայքերը" : "My Websites" })).toBeVisible();
  expect((await context.cookies("http://localhost:3000")).find((cookie) => cookie.name === "saas_locale")?.value).toBe(nextLocale);
  await expect(page.locator("html")).toHaveAttribute("lang", nextLocale);
  await page.unroute("**/api/account/language");
});

test("/admin canonical header Language uses the existing interface locale and persistence", async ({ page, context }) => {
  await authenticate(page);
  const persistence = captureLanguagePersistence(page);

  await page.goto("/admin/translations");
  await expect(page.getByRole("button", { name: /signed in as/i })).toBeVisible();
  const language = page.locator('.header-builder-element--language select[aria-label="Interface language"]:visible');
  await expect(language).toHaveCount(1);
  await expect(page.locator(".saas-admin-shell .saas-shell-header-actions select")).toHaveCount(0);
  const nextLocale = await language.inputValue() === "hy" ? "en" : "hy";
  await language.selectOption(nextLocale);

  await expect.poll(() => persistence.writes).toEqual([{ locale: nextLocale }]);
  await expect(page.getByRole("heading", { name: nextLocale === "hy" ? "Թարգմանություններ" : "Translations" }).first()).toBeVisible();
  expect((await context.cookies("http://localhost:3000")).find((cookie) => cookie.name === "saas_locale")?.value).toBe(nextLocale);
  await expect(page.locator("html")).toHaveAttribute("lang", nextLocale);
  await page.unroute("**/api/account/language");
});

for (const destination of [
  { menu: "My Websites", path: "/app" },
  { menu: "Admin Panel", path: "/admin" },
]) {
  test(`public-to-${destination.path} client navigation keeps the header interface-language provider`, async ({ page, context }) => {
    await authenticate(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const persistence = captureLanguagePersistence(page);

    await page.goto("/");
    await page.getByRole("button", { name: /signed in as/i }).click();
    await page.getByRole("menuitem", { name: destination.menu, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${destination.path}$`));

    const language = page.locator('.header-builder-element--language select[aria-label="Interface language"]:visible');
    await expect(language).toHaveCount(1);
    const nextLocale = await language.inputValue() === "hy" ? "en" : "hy";
    await language.selectOption(nextLocale);
    await expect.poll(() => persistence.writes).toEqual([{ locale: nextLocale }]);
    expect((await context.cookies("http://localhost:3000")).find((cookie) => cookie.name === "saas_locale")?.value).toBe(nextLocale);
    expect((await context.cookies("http://localhost:3000")).some((cookie) => cookie.name === "website_content_language_root")).toBe(false);

    await page.locator('header.site-header a[href="/"]').first().click();
    await expect(page).toHaveURL("http://localhost:3000/");
    await expect(page.locator('.header-builder-element--language select[aria-label="Website language"]:visible')).toHaveCount(1);
    await page.getByRole("button", { name: /signed in as/i }).click();
    await page.getByRole("menuitem", { name: destination.menu, exact: true }).click();
    await expect(language).toHaveValue(nextLocale);
    expect(errors).toEqual([]);
  });
}

test("Root Builder preview keeps its content-language callback path", () => {
  const dashboardBuilder = readFileSync("components/dashboard/DashboardBuilder.tsx", "utf8");
  const headerView = readFileSync("components/HeaderShellView.tsx", "utf8");

  expect(dashboardBuilder).toContain("languageSwitcherPreviewOnly={true}");
  expect(dashboardBuilder).toContain("onContentLanguageChange={setContentLanguage}");
  expect(headerView).toContain("builderDraftPreview ? handleBuilderPreviewLanguageChange : undefined");
});

test("Root Builder iframe preview keeps the website-language control preview-only", async ({ page, context }) => {
  await authenticate(page);
  await page.goto("/dashboard?page=header");

  const preview = page.frameLocator("iframe.builder-iframe-comparison-frame");
  const headerLanguage = preview.locator('.website-language-switcher select[aria-label="Website language"]');
  await expect(headerLanguage).toBeVisible();
  await expect(preview.locator('select[aria-label="Interface language"]')).toHaveCount(0);

  await headerLanguage.selectOption("ru");
  await expect(headerLanguage).toHaveValue("ru");
  expect((await context.cookies("http://localhost:3000")).some((cookie) => cookie.name === "website_content_language_root")).toBe(false);
});

test("tenant storefront Language remains a website-content control", async ({ page, context }) => {
  await page.goto("/devstack");
  const tenantLanguage = page.locator('.header-builder-element--language select[aria-label="Website language"]:visible').first();
  await expect(tenantLanguage).toBeVisible();
  await expect(page.locator('select[aria-label="Interface language"]:visible')).toHaveCount(0);

  await tenantLanguage.selectOption("en");
  await expect.poll(() => page.evaluate(() => document.cookie)).toContain(
    `website_content_language_${tenantWebsite.id}=en`,
  );
  expect((await context.cookies("http://localhost:3000")).some((cookie) => cookie.name === "saas_locale")).toBe(false);
});
