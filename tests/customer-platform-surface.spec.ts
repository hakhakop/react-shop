import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { loadEnvConfig } from "@next/env";
import { authCookieName, createSessionToken } from "@/lib/auth";
import { getRuntimeDataDir } from "@/lib/runtimeDataDir";
import { classifyRouteSurface, usesPlatformFooter, usesPlatformHeader } from "@/lib/routeSurface";
import { getAdminNavigation } from "@/lib/adminNavigation";

loadEnvConfig(process.cwd(), true);

// Reuse an existing owner and ready tenant without creating or changing data.
async function authenticateExistingOwner(page: Page) {
  const users = JSON.parse(readFileSync(path.join(getRuntimeDataDir(), "users.json"), "utf8"));
  const websites = JSON.parse(readFileSync(path.join(getRuntimeDataDir(), "websites.json"), "utf8"));
  const website = websites.find((site: any) => site.status === "active" &&
    users.some((user: any) => user.id === site.ownerId && user.role === "user"));
  if (!website) throw new Error("This read-only browser check needs an existing active customer-owned website.");
  await page.context().addCookies([{
    name: authCookieName, value: createSessionToken(website.ownerId),
    url: test.info().project.use.baseURL as string,
  }]);
  return website.id as string;
}

const surfaces = [
  ["/", "platform-public"], ["/templates", "platform-public"],
  ["/templates/business", "platform-public"],
  ["/app", "customer-management"], ["/app/settings", "customer-management"],
  ["/app/websites", "customer-management"], ["/app/websites/new", "customer-management"],
  ["/app/websites/immutable-id/settings", "customer-management"],
  ["/app/websites/immutable-id/builder", "builder"],
  ["/app/websites/immutable-id/preview", "preview"],
  ["/dashboard", "operator"], ["/dashboard/preview", "operator"],
  ["/admin", "admin"], ["/admin/users", "admin"], ["/app/websites/root/settings", "operator"], ["/app/websites/root-website/settings", "operator"], ["/login", "authentication"],
  ["/app/future-workspace", "customer-isolated"],
] as const;

test("route surfaces opt management pages into platform chrome and keep workspaces isolated", () => {
  for (const [path, surface] of surfaces) {
    expect(classifyRouteSurface(path)).toBe(surface);
    expect(classifyRouteSurface(`${path}/`)).toBe(surface);
    expect(usesPlatformHeader(surface)).toBe(["platform-public", "customer-management", "admin"].includes(surface));
    expect(usesPlatformFooter(surface)).toBe(surface === "platform-public");
  }
  expect(classifyRouteSurface("/jack", { tenantStorefront: true })).toBe("tenant-storefront");
  expect(classifyRouteSurface("/my-account", { tenantStorefront: true })).toBe("tenant-storefront");
  expect(usesPlatformHeader("tenant-storefront")).toBe(false);
  expect(classifyRouteSurface("/jack/stories", { tenantSlugs: ["jack"] })).toBe("tenant-storefront");
});

test("admin contextual navigation preserves admin and super-admin destination roles", () => {
  const user = { role: "admin" } as Parameters<typeof getAdminNavigation>[1];
  const superAdmin = { role: "super_admin" } as Parameters<typeof getAdminNavigation>[1];
  const adminHrefs = getAdminNavigation("/admin", user).map((item) => item.href);
  const superAdminHrefs = getAdminNavigation("/admin", superAdmin).map((item) => item.href);
  expect(adminHrefs).toEqual([
    "/admin", "/admin/websites", "/admin/global-starters", "/admin/users",
  ]);
  expect(superAdminHrefs).toEqual([
    ...adminHrefs, "/admin/packages", "/admin/translations",
  ]);
});

test("customer management keeps the canonical platform header across navigation and mobile", async ({ page }) => {
  const websiteId = await authenticateExistingOwner(page);
  for (const path of ["/app", "/app/settings", `/app/websites/${websiteId}/settings`, "/app/websites/new", "/app/websites"]) {
    await page.goto(path);
    await expect(page.locator("header.site-header")).toBeVisible();
    await expect(page.locator('[data-route-surface="customer-management"]')).toBeVisible();
    await expect(page.locator(".saas-shell-sidebar")).toHaveCount(0);
    await expect(page.locator("header.site-header")).toHaveAttribute("data-overlap-header", "false");
    await expect(page.getByRole("button", { name: /Account, signed in as/ })).toBeVisible();
    if (path !== "/app") {
      await expect(page.getByRole("link", { name: "Back to My Websites" })).toHaveAttribute("href", "/app");
    }
    await expect(page.locator(".saas-customer-shell").getByRole("button", { name: /dark mode|light mode/i })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Interface language" })).toBeVisible();
  }
  await page.goto("/app");
  await expect(page.getByRole("link", { name: "Back to My Websites" })).toHaveCount(0);
  for (const path of ["/", "/templates"]) {
    await page.goto(path);
    await expect(page.locator("header.site-header")).toBeVisible();
    await expect(page.locator(".saas-shell-sidebar")).toHaveCount(0);
  }
  await page.goto("/");
  await page.getByRole("button", { name: /Account, signed in as/ }).click();
  await page.getByRole("menuitem", { name: "My Websites" }).click();
  await expect(page).toHaveURL(/\/app(?:\?|$)/);
  await expect(page.locator("header.site-header")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator("header.site-header")).toHaveAttribute("data-overlap-header", "false");
  await expect(page.locator(".site-main")).toHaveCSS("opacity", "1");
  await expect.poll(async () => page.evaluate(() => {
    const header = document.querySelector("header.site-header")!.getBoundingClientRect();
    const title = document.querySelector(".saas-shell-header")!.getBoundingClientRect();
    return title.top >= header.bottom;
  })).toBe(true);
  await page.screenshot({ path: test.info().outputPath("customer-desktop.png"), fullPage: true });
  await page.getByRole("link", { name: "Edit Website", exact: true }).first().click();
  await expect(page.locator(".builder-dashboard")).toBeVisible();
  await expect(page.getByRole("button", { name: /Account, signed in as/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "My Websites", exact: true })).toHaveAttribute("href", "/app");
  await page.getByRole("link", { name: "My Websites", exact: true }).click();
  await expect(page).toHaveURL(/\/app(?:\?|$)/);
  await expect(page.locator("header.site-header")).toBeVisible();
  await page.getByRole("link", { name: "Preview Website", exact: true }).first().click();
  await expect(page.locator("[data-tenant-website-root]")).toBeVisible();
  await expect(page.locator("header.site-header--service")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Account, signed in as/ })).toHaveCount(0);
  await page.goBack();
  await expect(page.locator("header.site-header--service")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Account, signed in as/ }).click();
  await expect(page.getByRole("menu", { name: "WebPages account" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "WebPages account" })).toHaveCount(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator(".site-main")).toHaveCSS("opacity", "1");
  await expect.poll(async () => page.evaluate(() => {
    const header = document.querySelector("header.site-header")!.getBoundingClientRect();
    const title = document.querySelector(".saas-shell-header")!.getBoundingClientRect();
    return title.top >= header.bottom;
  })).toBe(true);
  await page.getByRole("button", { name: "Toggle navigation menu" }).click();
  await expect(page.getByRole("button", { name: "Toggle navigation menu" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".site-header-mobile-drawer-wrapper.is-open")).toBeVisible();
  await page.getByRole("button", { name: "Toggle navigation menu" }).click();
  await expect(page.getByRole("button", { name: "Toggle navigation menu" })).toHaveAttribute("aria-expanded", "false");
  await page.screenshot({ path: test.info().outputPath("customer-mobile.png"), fullPage: true });
});

test("Builder, preview, operator and tenant surfaces remain isolated", async ({ page }) => {
  const websiteId = await authenticateExistingOwner(page);
  for (const path of [`/app/websites/${websiteId}/builder`, `/app/websites/${websiteId}/preview`, "/dashboard", "/app/websites/root/settings"]) {
    await page.goto(path);
    await expect(page.locator('[data-route-surface="customer-management"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Account, signed in as/ })).toHaveCount(0);
    if (path.endsWith("/builder")) await expect(page.locator(".builder-dashboard")).toBeVisible();
    if (path === "/dashboard" || path === "/admin") await expect(page.locator(".builder-dashboard")).toHaveCount(0);
  }
  await page.goto("/jack");
  await expect(page.getByRole("button", { name: /Account, signed in as/ })).toHaveCount(0);
  await expect(page.locator("header.site-header").first()).toBeVisible();
  await expect(page.locator('[data-route-surface="customer-management"]')).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.locator("header.site-header")).toBeVisible();
  await expect(page.locator("[data-route-surface='admin']")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Administration" })).toHaveCount(0);
  await expect(page.getByText(/access denied|not authorized/i)).toBeVisible();
});

test("storefront Account still renders WooCommerce authentication without a platform menu", () => {
  const module = { exports: {} as { default: React.ComponentType<{ context: "storefront" }> } };
  const dependencies: Record<string, unknown> = {
    react: React,
    "react/jsx-runtime": require("react/jsx-runtime"),
    "next/navigation": { useRouter: () => ({}) },
    "next/link": { __esModule: true, default: (props: any) => React.createElement("a", props) },
    "lucide-react": require("lucide-react"),
    "@/components/ui/SiteIcon": { SiteIcon: () => null },
  };
  new Function("require", "module", "exports", ts.transpileModule(readFileSync("components/HeaderAccountButton.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText)((name: string) => dependencies[name], module, module.exports);
  const markup = renderToStaticMarkup(React.createElement(module.exports.default, { context: "storefront" }));
  expect(markup).toContain('href="/my-account"');
  expect(markup).not.toContain("WebPages account");
  expect(markup).not.toContain('role="menu"');
});

test("authorized operators retain their dedicated admin presentation", async ({ page }) => {
  const users = JSON.parse(readFileSync(path.join(getRuntimeDataDir(), "users.json"), "utf8"));
  const operator = users.find((user: any) => user.role === "super_admin");
  if (!operator) throw new Error("This read-only browser check needs an existing super-admin.");
  await page.context().addCookies([{
    name: authCookieName, value: createSessionToken(operator.id),
    url: test.info().project.use.baseURL as string,
  }]);
  await page.goto("/admin");
  await expect(page.locator(".saas-shell-sidebar")).toHaveCount(0);
  await expect(page.locator("header.site-header")).toBeVisible();
  await expect(page.locator('[data-route-surface="admin"]')).toBeVisible();
  await expect(page.getByRole("button", { name: /Account, signed in as/ })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Administration" }).getByRole("link")).toHaveText([
    "Overview", "All Websites", "Global Starters", "Users", "Packages", "Translations",
  ]);
  await page.getByRole("button", { name: /Account, signed in as/ }).click();
  await expect(page.getByRole("menuitem", { name: "Admin Panel" })).toHaveAttribute("href", "/admin");
  await expect(page.locator("header.site-header a[href='/']").first()).toBeVisible();
  await page.locator("header.site-header a[href='/']").first().click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/admin");
  await page.goto("/admin/websites");
  await expect(page.getByRole("navigation", { name: "Administration" }).getByRole("link", { name: "Global Starters" })).toHaveAttribute("href", "/admin/global-starters");
  await page.goto("/admin/packages");
  await expect(page.locator("[data-route-surface='admin']")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Administration" }).getByRole("link", { name: "Packages" })).toBeVisible();
  await page.goto("/admin/translations");
  await expect(page.getByRole("navigation", { name: "Administration" }).getByRole("link", { name: "Translations" })).toHaveAttribute("href", "/admin/translations");
  await page.goto("/admin");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("navigation", { name: "Administration" })).toBeVisible();
  await page.getByRole("navigation", { name: "Administration" }).getByRole("link", { name: "Global Starters" }).click();
  await expect(page).toHaveURL(/\/admin\/global-starters(?:\?|$)/);
  await page.goto("/app/websites/root/settings");
  await expect(page.locator(".saas-shell-sidebar")).toBeVisible();
  await expect(page.locator("header.site-header")).toHaveCount(0);
});
