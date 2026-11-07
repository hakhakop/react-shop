import { expect, test } from "@playwright/test";
import type { BuilderLayout, BuilderLayoutBlock } from "@/lib/builderLayouts";
import {
  DYNAMIC_CONTENT_SOURCE_CAPABILITIES,
  dynamicContentCapabilitiesForScope,
} from "@/lib/dynamicContentCapabilities";
import { materializeBuilderDynamicContent } from "@/lib/builderDynamicContentMaterializer.server";
import { resolveDynamicContentContexts } from "@/lib/dynamicContentProviders.server";
import type { DynamicItemContext } from "@/lib/dynamicContent";
import type { SaaSWebsite } from "@/lib/websites";
import { listPublicGlobalStarters } from "@/lib/globalStarters";
import { readActiveSubscriptionPackages } from "@/lib/subscriptions";

const descriptor = (source: "subscription-package" | "global-starter") => ({
  provider: "webpages",
  source,
  mode: "collection" as const,
});

const layoutFor = (
  gridSource: "static" | "global-starters",
  dynamicContext = descriptor(gridSource === "global-starters" ? "global-starter" : "subscription-package"),
  dynamicBindings: NonNullable<BuilderLayoutBlock["gridItems"]>[number]["dynamicBindings"] = {},
): BuilderLayout => ({
  version: 1,
  key: "page:platform-dynamic-source-test",
  page: "page:platform-dynamic-source-test",
  updatedAt: "2026-10-05T00:00:00.000Z",
  sections: [{
    id: "platform-source-section",
    kind: "content",
    title: "Platform dynamic source test",
    background: "#fff",
    visible: true,
    rows: [{
      id: "platform-source-row",
      layout: "1-col",
      columns: [{
        id: "platform-source-column",
        elements: [{
          id: "platform-source-grid",
          kind: "grid",
          gridSource,
          gridItems: [{
            id: "platform-source-template",
            title: "Static fallback",
            text: "Fallback text",
            imageUrl: "/fallback.jpg",
            hoverImageUrl: "/fallback-hover.jpg",
            buttonLabel: "Learn more",
            buttonUrl: "/fallback",
            dynamicContext,
            dynamicBindings,
          }],
        }],
      }],
    }],
  }],
});

const gridOf = (layout: BuilderLayout) =>
  layout.sections[0].rows?.[0].columns[0].elements[0] as BuilderLayoutBlock;

const tenantWebsite = { id: "tenant-website" } as SaaSWebsite;

test("platform sources are available to root Builder capabilities and omitted from tenant capabilities", () => {
  const root = dynamicContentCapabilitiesForScope(DYNAMIC_CONTENT_SOURCE_CAPABILITIES, "platform");
  const tenant = dynamicContentCapabilitiesForScope(DYNAMIC_CONTENT_SOURCE_CAPABILITIES, "website");
  const gridSources = (capabilities: typeof root) => capabilities.flatMap((capability) =>
    capability.gridSource ? [capability.gridSource] : [],
  );

  expect(gridSources(root)).toContain("global-starters");
  expect(gridSources(tenant)).not.toContain("global-starters");
  expect(tenant.some((capability) => capability.key === "woocommerce-product-collection")).toBe(true);
  const packageCapability = root.find((capability) => capability.key === "webpages-package-collection");
  expect(packageCapability?.fields?.map((field) => field.path)).toEqual(expect.arrayContaining([
    "id", "name", "description", "priceText", "type", "features", "displayOrder", "url",
  ]));
  expect(packageCapability?.gridSource).toBeUndefined();
  expect(tenant.some((capability) => capability.key === "webpages-package-collection")).toBe(false);
});

test("root runtime resolves active Packages into bindable Grid card fields", async () => {
  const packages = await readActiveSubscriptionPackages();
  const contexts = await resolveDynamicContentContexts({ descriptor: descriptor("subscription-package") });
  expect(contexts).toHaveLength(packages.length);
  expect(contexts.length).toBeGreaterThan(0);
  expect(contexts[0]).toMatchObject({
    id: packages[0].id,
    fields: {
      name: { type: "string", value: packages[0].name },
      description: { type: "richText", value: packages[0].description },
      priceText: { type: "string", value: packages[0].priceText },
      type: { type: "string", value: packages[0].type },
      features: { type: "richText" },
      url: { type: "url", value: "/register" },
    },
  });
  const authored = layoutFor("static", descriptor("subscription-package"), {
    title: { path: "name", valueType: "string" },
    meta: { path: "priceText", valueType: "string" },
    text: { path: "features", valueType: "richText" },
    buttonUrl: { path: "url", valueType: "url" },
  });
  const materialized = await materializeBuilderDynamicContent(authored);
  const card = gridOf(materialized.renderLayout).gridItems?.[0];
  expect(card).toMatchObject({
    title: packages[0].name,
    meta: packages[0].priceText,
    buttonUrl: "/register",
  });
  expect(card?.text).toContain("<li>");
  expect(card?.dynamicBindings).toBeUndefined();
});

test("Global Starters retain their public media and link projections in root Grid rendering", async () => {
  const starters = await listPublicGlobalStarters();
  const contexts = await resolveDynamicContentContexts({ descriptor: descriptor("global-starter") });
  expect(contexts).toHaveLength(starters.length);
  expect(contexts[0]).toMatchObject({
    id: starters[0].id,
    fields: {
      publicUrl: { type: "url", value: "/templates/" + starters[0].id },
      previewUrl: { type: "url", value: "/templates/" + starters[0].id },
      startUrl: { type: "url" },
    },
  });
  expect(contexts[0]).not.toHaveProperty("sourceWebsiteId");
  expect(DYNAMIC_CONTENT_SOURCE_CAPABILITIES.find((capability) => capability.gridSource === "global-starters")?.fields?.map((field) => field.path)).toEqual(expect.arrayContaining([
    "previewImageUrl", "hoverImageUrl", "publicUrl", "previewUrl", "startUrl",
  ]));

  const projectedContext: DynamicItemContext = {
    id: "starter-proof",
    fields: {
      previewImageUrl: { type: "url", value: "https://assets.example/preview.jpg" },
      hoverImageUrl: { type: "url", value: "https://assets.example/hover.jpg" },
      publicUrl: { type: "url", value: "/templates/starter-proof" },
    },
  };
  const authored = layoutFor("global-starters", descriptor("global-starter"), {
    imageUrl: { path: "previewImageUrl", valueType: "url" },
    hoverImageUrl: { path: "hoverImageUrl", valueType: "url" },
    buttonUrl: { path: "publicUrl", valueType: "url" },
  });
  const materialized = await materializeBuilderDynamicContent(authored, {
    resolveContexts: async () => [projectedContext],
  });
  expect(gridOf(materialized.renderLayout).gridItems?.[0]).toMatchObject({
    imageUrl: "https://assets.example/preview.jpg",
    hoverImageUrl: "https://assets.example/hover.jpg",
    buttonUrl: "/templates/starter-proof",
  });
});

test("platform package and Global Starter providers reject tenant-scope runtime requests", async () => {
  for (const source of ["subscription-package", "global-starter"] as const) {
    await expect(resolveDynamicContentContexts({
      website: tenantWebsite,
      descriptor: descriptor(source),
    })).rejects.toThrow("only in the root WebPages Builder");
  }
  await expect(resolveDynamicContentContexts({
    website: tenantWebsite,
    descriptor: { provider: "webpages", source: "subscription-package", mode: "single" },
  })).rejects.toThrow("only in the root WebPages Builder");

  const authored = layoutFor("static", descriptor("subscription-package"), {
    title: { path: "name", valueType: "string" },
  });
  const result = await materializeBuilderDynamicContent(authored, { website: tenantWebsite });
  expect(gridOf(result.renderLayout).gridItems?.[0]?.title).toBe("Static fallback");
  expect(JSON.stringify(result.renderLayout)).not.toContain((await readActiveSubscriptionPackages())[0].name);
  expect(result.diagnostics.some((diagnostic) => diagnostic.status === "fallback" && diagnostic.message?.includes("root WebPages Builder"))).toBe(true);

  const starterLayout = layoutFor("global-starters");
  const starterResult = await materializeBuilderDynamicContent(starterLayout, { website: tenantWebsite });
  expect(gridOf(starterResult.renderLayout).gridItems?.[0]?.title).toBe("Static fallback");
  expect(JSON.stringify(starterResult.renderLayout)).not.toContain((await listPublicGlobalStarters())[0].name);
});
