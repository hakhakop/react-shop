import { expect, test } from "@playwright/test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWebsite } from "@/lib/websites";
import { initializeWebsiteBuilderData } from "@/lib/websiteBuilderData";
import type { SaaSWebsite } from "@/lib/websites";

const timestamp = "2026-10-08T00:00:00.000Z";
const globalStarterId = "global-test-store-starter";

function sourceWebsite(): SaaSWebsite {
  return {
    id: "source-store",
    ownerId: "source-owner",
    name: "Source Store",
    slug: "source-store",
    type: "e-commerce",
    domain: null,
    primaryDomain: null,
    domains: [],
    description: "Source website for a Global Starter.",
    timeZone: "Asia/Yerevan",
    language: "hy",
    primaryLanguage: "hy",
    enabledLanguages: ["hy"],
    status: "ready",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

async function withIsolatedWebsiteData<T>(run: (dataDir: string) => Promise<T>) {
  const previousDataDir = process.env.WEBPAGES_DATA_DIR;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "webpages-creation-flow-"));
  process.env.WEBPAGES_DATA_DIR = dataDir;
  try {
    return await run(dataDir);
  } finally {
    if (previousDataDir === undefined) delete process.env.WEBPAGES_DATA_DIR;
    else process.env.WEBPAGES_DATA_DIR = previousDataDir;
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("starter metadata controls technical website type and creation stays preparing and owner-scoped", async () => {
  await withIsolatedWebsiteData(async (dataDir) => {
    const source = sourceWebsite();
    await writeFile(path.join(dataDir, "websites.json"), `${JSON.stringify([source], null, 2)}\n`);
    await writeFile(path.join(dataDir, "global-starters.json"), `${JSON.stringify([{
      id: globalStarterId,
      sourceWebsiteId: source.id,
      title: "Storefront Starter",
      description: "A storefront source.",
      category: "Lifestyle",
      sortOrder: 1,
      enabled: true,
      preview: { tone: "sage", rows: [80, 60] },
      createdAt: timestamp,
      updatedAt: timestamp,
    }], null, 2)}\n`);
    await initializeWebsiteBuilderData({ websiteId: source.id, websiteName: source.name, starterId: "modern-business" });

    const staticResult = await createWebsite({
      ownerId: "customer-owner",
      name: "Creative Site",
      slug: "creative-site",
      starterId: "creative-agency",
      type: "e-commerce", // A non-Blank starter's server metadata is authoritative.
    });
    if ("error" in staticResult) throw new Error(staticResult.error);
    expect(staticResult.website).toMatchObject({
      ownerId: "customer-owner",
      type: "business",
      websiteCategory: "Business",
      status: "preparing",
    });

    const blankResult = await createWebsite({
      ownerId: "customer-owner",
      name: "Blank Store",
      slug: "blank-store",
      starterId: "blank",
      type: "e-commerce",
    });
    if ("error" in blankResult) throw new Error(blankResult.error);
    expect(blankResult.website).toMatchObject({
      ownerId: "customer-owner",
      type: "e-commerce",
      websiteCategory: "Online Store",
      status: "preparing",
    });

    const globalResult = await createWebsite({
      ownerId: "customer-owner",
      name: "Cloned Store",
      slug: "cloned-store",
      starterId: globalStarterId,
      type: "business", // Global type comes from the validated source website.
    });
    if ("error" in globalResult) throw new Error(globalResult.error);
    expect(globalResult.website).toMatchObject({
      ownerId: "customer-owner",
      type: "e-commerce",
      websiteCategory: "Online Store",
      status: "preparing",
    });
    expect(globalResult.website.id).not.toBe(source.id);

    const sourceLayouts = JSON.parse(await readFile(path.join(dataDir, "websites", source.id, "builder-layouts.json"), "utf8"));
    const clonedLayouts = JSON.parse(await readFile(path.join(dataDir, "websites", globalResult.website.id, "builder-layouts.json"), "utf8"));
    expect(clonedLayouts).toEqual(sourceLayouts);
  });
});

test("a disabled Global Starter cannot be submitted to provisioning", async () => {
  await withIsolatedWebsiteData(async (dataDir) => {
    const source = sourceWebsite();
    await writeFile(path.join(dataDir, "websites.json"), `${JSON.stringify([source], null, 2)}\n`);
    await writeFile(path.join(dataDir, "global-starters.json"), `${JSON.stringify([{
      id: globalStarterId,
      sourceWebsiteId: source.id,
      title: "Disabled Storefront",
      description: "Unavailable starter.",
      category: "Lifestyle",
      sortOrder: 1,
      enabled: false,
      preview: { tone: "sage", rows: [80, 60] },
      createdAt: timestamp,
      updatedAt: timestamp,
    }], null, 2)}\n`);

    const result = await createWebsite({
      ownerId: "customer-owner",
      name: "Should Not Exist",
      slug: "should-not-exist",
      starterId: globalStarterId,
    });
    expect(result).toEqual({ error: "The selected Global Starter is no longer available." });
    expect(JSON.parse(await readFile(path.join(dataDir, "websites.json"), "utf8"))).toHaveLength(1);
  });
});
