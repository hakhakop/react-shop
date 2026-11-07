import { expect, test } from "@playwright/test";

test.describe("WebPages platform Account menu", () => {
  test("keeps sign-in simple when signed out", async ({ page }) => {
    await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: { user: null } }));
    await page.goto("/");
    const account = page.getByRole("link", { name: "Log in to account" });
    await expect(account).toBeVisible();
    await account.click();
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
  });

  test("opens the platform menu, supports keyboard navigation, and closes on Escape", async ({ page }) => {
    await page.route("**/api/auth/me", (route) => route.fulfill({
      status: 200,
      json: { user: { id: "test-user", name: "Sam User", email: "sam@example.test", role: "user" } },
    }));
    await page.goto("/");
    const account = page.getByRole("button", { name: "Account, signed in as Sam User" });
    await expect(account).toBeVisible();
    await account.click();

    const menu = page.getByRole("menu", { name: "WebPages account" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText([
      "My Websites",
      "Create Website",
      "Account Settings",
      "Log Out",
    ]);
    await expect(menu.getByRole("separator")).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "My Websites" })).toHaveAttribute("href", "/app");
    await expect(menu.getByRole("menuitem", { name: "Create Website" })).toHaveAttribute("href", "/templates");
    await expect(menu.getByRole("menuitem", { name: "Account Settings" })).toHaveAttribute("href", "/app/settings");
    await expect(menu.getByRole("menuitem", { name: "Admin Panel" })).toHaveCount(0);

    await expect(menu.getByRole("menuitem", { name: "My Websites" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Create Website" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(account).toBeFocused();
    await expect(account).toHaveAttribute("aria-expanded", "false");

    await account.click();
    await page.keyboard.press("Tab");
    await expect(menu).toBeHidden();
    await expect(page.locator(":focus")).not.toHaveAttribute("role", "menuitem");
  });

  test("keeps the menu usable in the mobile header and closes after navigation", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/auth/me", (route) => route.fulfill({
      status: 200,
      json: { user: { id: "test-user", name: "Sam User", email: "sam@example.test", role: "user" } },
    }));
    await page.goto("/");
    const account = page.getByRole("button", { name: "Account, signed in as Sam User" });
    await expect(account).toBeVisible();
    await account.click();
    const menu = page.getByRole("menu", { name: "WebPages account" });
    await expect(menu).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/templates(?:\?|$)/);
    await expect(menu).toHaveCount(0);
  });

  test("logs out through the existing endpoint", async ({ page }) => {
    await page.route("**/api/auth/me", (route) => route.fulfill({
      status: 200,
      json: { user: { id: "test-user", name: "Sam User", email: "sam@example.test", role: "user" } },
    }));
    let logoutCalled = false;
    await page.route("**/api/auth/logout", async (route) => {
      logoutCalled = true;
      await route.fulfill({ status: 200, json: { ok: true } });
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Account, signed in as Sam User" }).click();
    await page.getByRole("menuitem", { name: "Log Out" }).click();
    await expect(page).toHaveURL(/\/login(?:\?|$)/);
    expect(logoutCalled).toBe(true);
  });

  for (const role of ["admin", "super_admin"] as const) {
    test(`shows the Admin Panel entry for ${role}`, async ({ page }) => {
      await page.route("**/api/auth/me", (route) => route.fulfill({
        status: 200,
        json: { user: { id: "test-user", name: "Admin User", email: "admin@example.test", role } },
      }));
      await page.goto("/");
      await page.getByRole("button", { name: "Account, signed in as Admin User" }).click();
      const menu = page.getByRole("menu", { name: "WebPages account" });
      await expect(menu.getByRole("menuitem", { name: "Admin Panel" })).toHaveAttribute("href", "/admin");
      await expect(menu.getByRole("menuitem")).toHaveCount(5);
      await expect(menu.locator('a[href^="/admin/"]')).toHaveCount(0);
    });
  }
});
