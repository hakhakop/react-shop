import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import ts from "typescript";
import {
  activateWebsite,
  addWebsiteDomain,
  canAccessWebsiteBuilder,
  getWebsiteByIdOrSlug,
  isWebsitePreparing,
  readWebsites,
  setWebsitePrimaryDomain,
  type SaaSWebsite,
} from "@/lib/websites";
import { isSaaSAdmin } from "@/lib/authRoles";
import { updateUserSubscription } from "@/lib/auth";
import { deleteSubscriptionPackage, findSubscriptionPackageById, updateSubscriptionPackage } from "@/lib/subscriptions";

const timestamp = "2026-10-08T00:00:00.000Z";
const legacySubscription = {
  packageId: "legacy-package",
  packageName: "Legacy package",
  packageType: "Business Website",
  priceText: "$100 / month",
  requestedAt: "2026-07-01T00:00:00.000Z",
};

function website(id: string, ownerId = "owner", overrides: Partial<SaaSWebsite> = {}): SaaSWebsite {
  return {
    id,
    ownerId,
    name: id,
    slug: id,
    type: "business",
    domain: null,
    primaryDomain: null,
    domains: [],
    description: "Test website",
    timeZone: "Asia/Yerevan",
    language: "hy",
    primaryLanguage: "hy",
    enabledLanguages: ["hy"],
    status: "ready",
    createdAt: timestamp,
    updatedAt: timestamp,
    ...overrides,
  };
}

const activePackage = {
  id: "active-package",
  name: "Active Package",
  description: "Active test package",
  priceText: "$25 / month",
  type: "Business Website",
  features: ["Feature"],
  displayOrder: 1,
  isActive: true,
  createdAt: timestamp,
  updatedAt: timestamp,
};

const inactivePackage = { ...activePackage, id: "inactive-package", isActive: false };

function account(id: string, role: "user" | "admin") {
  return {
    id,
    email: `${id}@example.invalid`,
    passwordHash: "test-hash",
    name: id,
    role,
    subscription: { ...legacySubscription },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

async function withData<T>(run: (dataDir: string) => Promise<T>) {
  const previousDataDir = process.env.WEBPAGES_DATA_DIR;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "website-package-ownership-"));
  process.env.WEBPAGES_DATA_DIR = dataDir;
  try {
    return await run(dataDir);
  } finally {
    if (previousDataDir === undefined) delete process.env.WEBPAGES_DATA_DIR;
    else process.env.WEBPAGES_DATA_DIR = previousDataDir;
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function seed(dataDir: string, websites: SaaSWebsite[], users = [account("owner", "user"), account("operator", "admin")], packages = [activePackage, inactivePackage]) {
  await Promise.all([
    writeFile(path.join(dataDir, "websites.json"), `${JSON.stringify(websites, null, 2)}\n`),
    writeFile(path.join(dataDir, "users.json"), `${JSON.stringify(users, null, 2)}\n`),
    writeFile(path.join(dataDir, "subscription-packages.json"), `${JSON.stringify(packages, null, 2)}\n`),
  ]);
}

function loadPublishRoute(currentUser: ReturnType<typeof account>, overrides: Record<string, unknown> = {}) {
  const loaded = { exports: {} as Record<string, (...args: any[]) => any> };
  const dependencies: Record<string, unknown> = {
    "next/server": { NextRequest, NextResponse },
    "@/lib/auth": { getCurrentUser: async () => currentUser, isSaaSAdmin, updateUserSubscription },
    "@/lib/subscriptions": { findSubscriptionPackageById },
    "@/lib/websites": {
      activateWebsite,
      addWebsiteDomain,
      canAccessWebsiteBuilder,
      getWebsiteByIdOrSlug,
      isWebsitePreparing,
      setWebsitePrimaryDomain,
      ...overrides,
    },
  };
  const resolve = (name: string) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected import: ${name}`);
  };
  new Function("require", "module", "exports", ts.transpileModule(readFileSync("app/api/websites/[websiteId]/publish/route.ts", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText)(resolve, loaded, loaded.exports);
  return loaded.exports;
}

async function postPublish(
  route: Record<string, (...args: any[]) => any>,
  websiteId: string,
  packageId = activePackage.id,
  domainMode = "subdomain",
  domain?: string,
) {
  return route.POST(new NextRequest(`http://localhost/api/websites/${websiteId}/publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ packageId, domainMode, domain }),
  }), { params: Promise.resolve({ websiteId }) });
}

test("websites keep independent package snapshots and catalog changes do not rewrite assignments", async () => {
  await withData(async (dataDir) => {
    const originalA = {
      packageId: "active-package",
      packageName: "Original A Package",
      packageType: "Business Website",
      priceText: "$25 / month",
      activatedAt: timestamp,
    };
    const originalB = {
      packageId: "deleted-package",
      packageName: "Original B Package",
      packageType: "Store",
      priceText: "$50 / month",
      activatedAt: "2026-09-01T00:00:00.000Z",
    };
    const deletedPackage = { ...activePackage, id: "deleted-package", name: "Catalog B" };
    await seed(dataDir, [website("site-a", "owner", { plan: originalA }), website("site-b", "owner", { plan: originalB })], undefined, [activePackage, inactivePackage, deletedPackage]);

    const changed = await activateWebsite({
      websiteId: "site-a",
      plan: { packageId: "active-package", packageName: "Edited Catalog Name", packageType: "Updated Type", priceText: "$99 / month" },
    });
    expect("error" in changed).toBe(false);
    expect(await getWebsiteByIdOrSlug("site-b")).toMatchObject({ plan: originalB });

    await updateSubscriptionPackage("active-package", {
      name: "Renamed catalog package",
      description: activePackage.description,
      priceText: "$99 / month",
      type: activePackage.type,
      featuresText: "Feature",
      displayOrder: 1,
      isActive: false,
    });
    await deleteSubscriptionPackage("deleted-package");
    const recordsAfterCatalogChanges = await readWebsites();
    expect(recordsAfterCatalogChanges.find((item) => item.id === "site-a")?.plan).toMatchObject({
      packageName: "Edited Catalog Name", priceText: "$99 / month",
    });
    expect(recordsAfterCatalogChanges.find((item) => item.id === "site-b")?.plan).toEqual(originalB);

    const reassignedA = await activateWebsite({
      websiteId: "site-a",
      plan: { packageId: "active-package", packageName: "Current Assignment", packageType: "Business Website", priceText: "$25 / month" },
    });
    expect("error" in reassignedA).toBe(false);
    expect(await getWebsiteByIdOrSlug("site-b")).toMatchObject({ plan: originalB });
  });
});

test("planless websites are not backfilled and keep their existing access and readiness", async () => {
  await withData(async (dataDir) => {
    const planless = website("without-plan", "owner", { status: "active" });
    await seed(dataDir, [planless]);
    expect(await readWebsites()).toMatchObject([{ id: planless.id, status: "active" }]);
    expect((await getWebsiteByIdOrSlug(planless.id))?.plan).toBeUndefined();
    expect(canAccessWebsiteBuilder({ id: "owner", role: "user" } as never, planless)).toBe(true);
    expect(isWebsitePreparing(planless)).toBe(false);
    expect(await readFile(path.join(dataDir, "websites.json"), "utf8")).not.toContain("\"plan\"");
  });
});

test("Go Live assigns only the target website and preserves operator and owner legacy snapshots", async () => {
  await withData(async (dataDir) => {
    const users = [
      account("owner", "user"),
      account("operator", "admin"),
      ...Array.from({ length: 6 }, (_, index) => account(`legacy-customer-${index + 1}`, "user")),
    ];
    await seed(dataDir, [website("site-a"), website("site-b", "owner", {
      plan: { packageId: "other", packageName: "Site B Package", packageType: "Store", priceText: "$50 / month", activatedAt: timestamp },
    })], users);
    const before = await readFile(path.join(dataDir, "users.json"), "utf8");
    const response = await postPublish(loadPublishRoute(users[1]), "site-a");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
    const ownerManaged = await postPublish(loadPublishRoute(users[0]), "site-a");
    expect(ownerManaged.status).toBe(200);
    const savedUsers = JSON.parse(await readFile(path.join(dataDir, "users.json"), "utf8"));
    expect(savedUsers).toEqual(JSON.parse(before));
    expect((await getWebsiteByIdOrSlug("site-a"))?.plan).toMatchObject({
      packageId: activePackage.id,
      packageName: activePackage.name,
      packageType: activePackage.type,
      priceText: activePackage.priceText,
    });
    expect((await getWebsiteByIdOrSlug("site-b"))?.plan).toMatchObject({ packageName: "Site B Package" });
  });
});

test("Go Live keeps the platform subdomain as an alias when a custom domain is selected", async () => {
  await withData(async (dataDir) => {
    await seed(dataDir, [website("jack-black-mock", "owner", {
      primaryDomain: "jack-black-mock.webpages.am",
      domain: "jack-black-mock.webpages.am",
      domains: ["jack-black-mock.webpages.am"],
    })]);

    const response = await postPublish(
      loadPublishRoute(account("owner", "user")),
      "jack-black-mock",
      activePackage.id,
      "connect",
      "newstudio.webpages.am",
    );

    expect(response.status).toBe(200);
    const savedWebsite = await getWebsiteByIdOrSlug("jack-black-mock");
    expect(savedWebsite?.primaryDomain).toBe("newstudio.webpages.am");
    expect(savedWebsite?.domains).toEqual([
      "newstudio.webpages.am",
      "jack-black-mock.webpages.am",
    ]);
  });
});

test("Go Live validates authorization, readiness, active packages, and successful activation", async () => {
  await withData(async (dataDir) => {
    await seed(dataDir, [
      website("owned-by-someone-else", "owner", { status: "preparing" }),
      website("ready-website"),
    ]);
    const user = account("stranger", "user");
    const denied = await postPublish(loadPublishRoute(user), "owned-by-someone-else");
    expect(denied.status).toBe(404);

    const owner = account("owner", "user");
    const preparing = await postPublish(loadPublishRoute(owner), "owned-by-someone-else");
    expect(preparing.status).toBe(409);

    const inactive = await postPublish(loadPublishRoute(owner), "ready-website", inactivePackage.id);
    expect(inactive.status).toBe(400);
    expect((await getWebsiteByIdOrSlug("owned-by-someone-else"))?.status).toBe("preparing");

    const admin = account("operator", "admin");
    const activationFailure = await postPublish(loadPublishRoute(admin, {
      activateWebsite: async () => ({ error: "Website update failed." }),
    }), "owned-by-someone-else");
    expect(activationFailure.status).toBe(400);
    expect(await activationFailure.json()).toEqual({ error: "Website update failed." });
    expect((await getWebsiteByIdOrSlug("owned-by-someone-else"))?.plan).toBeUndefined();

    await updateSubscriptionPackage("active-package", {
      name: activePackage.name,
      description: activePackage.description,
      priceText: activePackage.priceText,
      type: activePackage.type,
      featuresText: "Feature",
      displayOrder: 1,
      isActive: false,
    });
    const deactivated = await postPublish(loadPublishRoute(owner), "ready-website", activePackage.id);
    expect(deactivated.status).toBe(400);
  });
});

function loadPortfolio(currentWebsites: SaaSWebsite[], legacy = legacySubscription) {
  const loaded = { exports: {} as Record<string, (...args: any[]) => any> };
  const icon = () => null;
  const dependencies: Record<string, unknown> = {
    "react/jsx-runtime": require("react/jsx-runtime"),
    "next/link": { __esModule: true, default: (props: unknown) => props },
    "lucide-react": new Proxy({}, { get: () => icon }),
    "@/components/saas/DeleteWebsiteButton": { __esModule: true, default: icon },
    "@/components/saas/GoLiveButton": { __esModule: true, default: icon },
    "@/components/saas/SaaSShell": { __esModule: true, default: icon },
    "@/lib/auth": { isSaaSSuperAdmin: () => false },
    "@/lib/websites": {
      getWebsiteRouteSegment: (item: SaaSWebsite) => item.slug,
      getWebsitesForOwner: async () => currentWebsites,
      isWebsitePreparing,
    },
    "@/lib/websiteBuilderLinks.server": { getDefaultWebsiteBuilderLinks: async () => ({ builderHref: "/builder", previewHref: "/preview" }) },
    "@/components/i18n/LanguageProvider": { T: (props: { k: string }) => props.k },
    "@/lib/subscriptions": { readActiveSubscriptionPackages: async () => [activePackage] },
  };
  const resolve = (name: string) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected import: ${name}`);
  };
  new Function("require", "module", "exports", ts.transpileModule(readFileSync("components/saas/MyWebsitesContent.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText)(resolve, loaded, loaded.exports);
  return loaded.exports.default({
    user: { id: "owner", name: "Owner", email: "owner@example.invalid", role: "user", subscription: legacy, createdAt: timestamp, updatedAt: timestamp },
    showAccountSummary: false,
  });
}

function collectText(node: unknown, output: string[] = []): string[] {
  if (typeof node === "string" || typeof node === "number") output.push(String(node));
  else if (Array.isArray(node)) node.forEach((child) => collectText(child, output));
  else if (node && typeof node === "object" && "props" in node) collectText((node as { props: { children?: unknown } }).props.children, output);
  return output;
}

test("My Websites renders only website.plan and labels account snapshots as legacy requests", async () => {
  const accountOnlyPlan = await loadPortfolio([website("account-only", "owner", { status: "active" })]);
  expect(collectText(accountOnlyPlan)).toContain("No package assignment recorded");

  const assignedWebsite = await loadPortfolio([website("assigned", "owner", {
    plan: { packageId: "site-package", packageName: "Website Package", packageType: "Business", priceText: "$1", activatedAt: timestamp },
  })]);
  expect(collectText(assignedWebsite)).toContain("Website Package");
});

test("account settings and admin customer views identify retained snapshots as legacy requests", async () => {
  const files = [
    "app/app/settings/page.tsx",
    "app/admin/users/page.tsx",
    "app/admin/users/[userId]/page.tsx",
    "components/saas/MyWebsitesContent.tsx",
  ];
  for (const file of files) {
    expect(readFileSync(file, "utf8"), file).toContain("Legacy package request");
  }
});
