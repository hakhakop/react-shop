import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { authCookieName, createSessionToken } from "@/lib/auth";

type TestUser = { id: string; email: string; name: string; role: string };
const testUser = (() => {
  const user = (JSON.parse(readFileSync("data/users.json", "utf8")) as TestUser[])
    .find((candidate) => candidate.role === "user");
  if (!user) throw new Error("A customer fixture is required for website creation browser tests.");
  return user;
})();
const sessionToken = createSessionToken(testUser.id);

async function mockAuthentication(page: Page, mode: "login" | "register") {
  await page.route(`**/api/auth/${mode}`, async (route) => {
    await page.context().addCookies([{
      name: authCookieName,
      value: sessionToken,
      url: "http://localhost:3000",
      httpOnly: true,
      sameSite: "Lax",
    }]);
    await route.fulfill({
      status: mode === "register" ? 201 : 200,
      contentType: "application/json",
      body: JSON.stringify({
        user: { id: testUser.id, email: testUser.email, name: testUser.name, role: testUser.role },
        message: "Your account is ready.",
      }),
    });
  });
}

test("generic Create Website routes to Templates and invalid starter intent is rejected", async ({ page }) => {
  await page.goto("/app/websites/new");
  await expect(page).toHaveURL(/\/templates$/);
  await expect(page.locator('a[href="/templates/modern-business"]')).toBeVisible();

  await page.goto("/app/websites/new?starterId=global-unpublished-example");
  await expect(page).toHaveURL(/\/templates$/);
});

test("static starter selection survives registration and opens one-step setup", async ({ page }) => {
  await page.goto("/templates/modern-business");
  await page.getByRole("link", { name: "Start with this template" }).click();
  await expect(page).toHaveURL(/\/login\?/);
  const loginNext = new URL(page.url()).searchParams.get("next");
  expect(loginNext).toBe("/app/websites/new?starterId=modern-business");

  await page.locator('a[href^="/register?next="]').click();
  await expect(page).toHaveURL(/\/register\?/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(loginNext);
  await mockAuthentication(page, "register");
  await page.getByLabel(/Full name/i).fill("Creation Flow Test");
  await page.getByLabel(/Email/i).fill(testUser.email);
  await page.getByLabel(/Password/i).fill("password123");
  await page.locator('form.saas-auth-card button[type="submit"]').click();

  await expect(page).toHaveURL(/\/app\/websites\/new\?starterId=modern-business&registered=1$/);
  await expect(page.getByRole("heading", { name: "Modern Business" })).toBeVisible();
  await expect(page.locator('input[name="starterId"]')).toHaveValue("modern-business");
  await expect(page.locator('input[name="starterPicker"]')).toHaveCount(0);
  await expect(page.getByText("What are you creating?")).toHaveCount(0);
});

test("Global Starter selection survives login and opens setup with that same catalog ID", async ({ page }) => {
  await page.goto("/templates");
  const createLink = page.locator('a[href^="/app/websites/new?starterId=global-"]').first();
  await expect(createLink).toBeVisible();
  const href = await createLink.getAttribute("href");
  const selectedStarterId = new URL(href!, "http://localhost:3000").searchParams.get("starterId");
  expect(selectedStarterId).toMatch(/^global-/);
  await createLink.click();

  await expect(page).toHaveURL(/\/login\?/);
  const nextPath = new URL(page.url()).searchParams.get("next");
  expect(nextPath).toBe(`/app/websites/new?starterId=${selectedStarterId}`);
  await mockAuthentication(page, "login");
  await page.getByLabel(/Email/i).fill(testUser.email);
  await page.getByLabel(/Password/i).fill("password123");
  await page.locator('form.saas-auth-card button[type="submit"]').click();

  await expect(page).toHaveURL(new RegExp(`/app/websites/new\\?starterId=${selectedStarterId}$`));
  await expect(page.locator('input[name="starterId"]')).toHaveValue(selectedStarterId!);
  await expect(page.getByRole("heading", { name: "Choose a starter template" })).toHaveCount(0);
});

test("Blank setup alone offers the compact technical website type choice", async ({ page }) => {
  await page.context().addCookies([{
    name: authCookieName,
    value: sessionToken,
    url: "http://localhost:3000",
    httpOnly: true,
    sameSite: "Lax",
  }]);
  await page.goto("/app/websites/new?starterId=blank");
  await expect(page.locator('select[name="websiteType"]')).toBeVisible();
  await expect(page.locator('input[name="starterPicker"]')).toHaveCount(0);

  await page.goto("/app/websites/new?starterId=modern-business");
  await expect(page.locator('select[name="websiteType"]')).toHaveCount(0);
});
