import HeaderShell, {
  resolveHeaderDropdownProjections,
} from "@/components/HeaderShell";
import type { HeaderBuilderDocumentKey } from "@/lib/headerBuilderDocumentKeys";
import FooterShell from "@/components/FooterShell";
import ScopedPreviewLinkRouter from "@/components/builder/ScopedPreviewLinkRouter";
import WebPagesFontLoader from "@/components/builder/WebPagesFontLoader";
import StorefrontBuilderRenderer, {
  type StorefrontBuilderRendererProps,
} from "@/components/builder/StorefrontBuilderRenderer";
import type { ReactNode } from "react";
import {
  getPublishedBuilderLayout,
  getBuilderPageBySystemRole,
  isBuilderCustomPageKey,
  normalizeBuilderLayoutKey,
  readBuilderCustomPages,
  type BuilderLayout,
  type BuilderLayoutKey,
} from "@/lib/builderLayouts";
import {
  getBuilderShellSettings,
  type BuilderShellSettings,
} from "@/lib/builderShell";
import {
  applyBuilderThemeSettings,
  type BuilderThemeSettings,
} from "@/lib/builderThemeSettings";
import { getBuilderThemeSettings } from "@/lib/builderThemeSettings.server";
import {
  resolveBuilderSpacing,
  type BuilderSpacingContext,
} from "@/lib/builderSpacing";
import { ensureWebsiteBuilderData } from "@/lib/websiteBuilderData";
import { getWebsiteRouteSegment, toPublicWebsite, type SaaSWebsite } from "@/lib/websites";
import { cookies } from "next/headers";
import { resolveContentSections } from "@/lib/builderContentLanguages";
import { Sparkles } from "lucide-react";
import { getPublishedHeaderDocumentSettings } from "@/lib/publishedHeaderDocumentSettings";
import { getUikitGlobalsCssVars } from "@/lib/uikitGlobals";
import { builderGlobalVisibilityClassName } from "@/lib/builderVisualStyle";
import { resolveBuilderMediaUrls } from "@/lib/builderMediaUrls";
import {
  getBuilderPageKeyForTenantPath,
  type WebsiteLinkProjection,
} from "@/lib/scopedPreviewLinks";
import { getWordPressMediaOrigin } from "@/lib/wordpressUrl";
import { materializeBuilderDynamicContent } from "@/lib/builderDynamicContentMaterializer.server";
import type { DynamicItemContext } from "@/lib/dynamicContent";
import BuilderIframeSelectionBridge from "@/components/builder/BuilderIframeSelectionBridge";
import BuilderDocumentRuntime from "@/components/builder/BuilderDocumentRuntime";
import {
  getNavigationRouteAliases,
  resolveCommerceRouteCandidate,
  resolveNavigationRouteAlias,
  resolveSystemRouteAlias,
} from "@/lib/navigationTargets";
import DefaultShopSurface from "@/components/website/DefaultShopSurface";
import { resolveCommerceRouteProjection } from "@/lib/commerceRouteProjection.server";
import type { CommerceRouteAlias } from "@/lib/navigationTargets";
import { getShopProducts } from "@/lib/shopProducts.server";

type WebsiteFrontendMode = "preview" | "domain" | "tenant-path";

type WebsiteFrontendProps = {
  website: SaaSWebsite;
  requestedPage: string;
  mode: WebsiteFrontendMode;
  pageLabelOverride?: string;
  rendererProps?: Omit<
    StorefrontBuilderRendererProps,
    "layout" | "page" | "pageLabel" | "website"
  >;
  fallbackContent?: ReactNode;
  /** Pre-resolved document ownership; selection remains outside rendering. */
  layoutOverride?: BuilderLayout;
  dynamicItemContextOverride?: DynamicItemContext;
  builderIframeSelection?: boolean;
  previewHeaderVariant?: "desktop" | "mobile";
  previewHeaderDocument?: HeaderBuilderDocumentKey;
  builderEditingContext?: "header" | "footer" | null;
  builderIframeDiagnostics?: "minimal" | "settled" | "rect" | "toolbar" | "full";
  pageNumber?: number;
  requestProductTagSlugs?: string[];
  /** Public registry-backed previews keep source resolution server-side while
   * giving client renderers only non-sensitive storefront context. */
  publicSurface?: boolean;
  /** Preserves a public Global Starter preview across authored navigation. */
  publicPreviewToken?: string;
};

type FrontendMaterializationCacheEntry = {
  expiresAt: number;
  value?: Awaited<ReturnType<typeof materializeBuilderDynamicContent>>;
  pending?: Promise<Awaited<ReturnType<typeof materializeBuilderDynamicContent>>>;
};

async function resolvePreviewDependency<T>(
  mode: WebsiteFrontendMode,
  label: string,
  pending: Promise<T>,
  fallback: T,
): Promise<T> {
  try {
    return await pending;
  } catch (error) {
    if (mode !== "preview") throw error;
    console.warn(`[website-preview] ${label} could not be resolved`, error);
    return fallback;
  }
}

// Storefront navigations repeatedly render the same published layout while a
// visitor moves between nearby pages. Share the in-flight projection and keep
// the short-lived render projection so a second navigation does not repeat all
// WooCommerce/WordPress provider reads. The layout timestamp is part of the
// key, so publishing a new layout naturally bypasses this cache.
const FRONTEND_MATERIALIZATION_TTL_MS = 30_000;
const frontendMaterializationCache = new Map<string, FrontendMaterializationCacheEntry>();

function frontendMaterializationKey(
  website: SaaSWebsite,
  layout: BuilderLayout,
  rootContext: DynamicItemContext | undefined,
  contentLanguage: string,
) {
  return `${website.id}:${layout.key}:${layout.updatedAt}:${contentLanguage}:${rootContext ? JSON.stringify(rootContext) : "root"}`;
}

async function materializeFrontendLayout(
  website: SaaSWebsite,
  layout: BuilderLayout,
  rootContext: DynamicItemContext | undefined,
  contentLanguage: string,
) {
  const key = frontendMaterializationKey(website, layout, rootContext, contentLanguage);
  const cached = frontendMaterializationCache.get(key);
  if (cached?.value && cached.expiresAt > Date.now()) return cached.value;
  if (cached?.pending) return cached.pending;

  const pending = materializeBuilderDynamicContent(layout, {
    website,
    rootContext,
  });
  frontendMaterializationCache.set(key, { pending, expiresAt: Date.now() + FRONTEND_MATERIALIZATION_TTL_MS });
  try {
    const value = await pending;
    frontendMaterializationCache.set(key, { value, expiresAt: Date.now() + FRONTEND_MATERIALIZATION_TTL_MS });
    return value;
  } catch (error) {
    if (frontendMaterializationCache.get(key)?.pending === pending) frontendMaterializationCache.delete(key);
    throw error;
  }
}

function spacing(value: string | undefined, context: BuilderSpacingContext) {
  return resolveBuilderSpacing(value, context).css;
}

function scopedShellCss(shellSettings: BuilderShellSettings) {
  const uikitGlobals = getUikitGlobalsCssVars(shellSettings);
  const uikitCss = Object.entries(uikitGlobals)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join("\n");
  return `
/* Tenant-owned UIkit tokens must live on the WebsiteFrontend root rather
   than document :root. The application shell also emits generic globals at
   document scope; putting an imported YOOtheme preset on :root lets one
   tenant's Card/Button tokens compete with another tenant's runtime. */
:where([data-scoped-preview-root], [data-domain-website-root]) {
${uikitCss}
  --builder-global-section-padding-top: ${spacing(shellSettings.sectionPaddingTop, "sectionPadding")};
  --builder-global-section-padding-bottom: ${spacing(shellSettings.sectionPaddingBottom, "sectionPadding")};
  --builder-global-section-margin-top: ${spacing(shellSettings.sectionMarginTop, "sectionMargin")};
  --builder-global-section-margin-bottom: ${spacing(shellSettings.sectionMarginBottom, "sectionMargin")};
  --builder-global-row-padding-top: ${spacing(shellSettings.rowPaddingTop, "rowPadding")};
  --builder-global-row-padding-bottom: ${spacing(shellSettings.rowPaddingBottom, "rowPadding")};
  --builder-global-row-margin-top: ${spacing(shellSettings.rowMarginTop, "rowMargin")};
  --builder-global-row-margin-bottom: ${spacing(shellSettings.rowMarginBottom, "rowMargin")};
  --builder-global-row-gap: ${spacing(shellSettings.rowGap, "rowGap")};
  --builder-global-column-gap: ${spacing(shellSettings.columnGap, "columnGap")};
  --builder-global-element-padding-top: ${spacing(shellSettings.elementPaddingTop, "elementPadding")};
  --builder-global-element-padding-right: ${spacing(shellSettings.elementPaddingRight, "elementPadding")};
  --builder-global-element-padding-bottom: ${spacing(shellSettings.elementPaddingBottom, "elementPadding")};
  --builder-global-element-padding-left: ${spacing(shellSettings.elementPaddingLeft, "elementPadding")};
  --builder-global-element-margin-top: ${spacing(shellSettings.elementMarginTop, "elementMargin")};
  --builder-global-element-margin-right: ${spacing(shellSettings.elementMarginRight, "elementMargin")};
  --builder-global-element-margin-bottom: ${spacing(shellSettings.elementMarginBottom, "elementMargin")};
  --builder-global-element-margin-left: ${spacing(shellSettings.elementMarginLeft, "elementMargin")};
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container {
  background: var(--uk-theme-page-container-background, transparent);
  color: var(--uk-theme-page-container-color, inherit);
  --uk-inverse: var(--uk-theme-page-container-color-mode, dark);
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container--full {
  background: var(--uk-theme-page-container-background, transparent);
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-margin-top {
  margin-top: var(--uk-theme-page-container-margin-top, 0);
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-margin-bottom {
  margin-bottom: var(--uk-theme-page-container-margin-bottom, 0);
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page {
  position: relative;
  border: 0 solid var(--uk-theme-page-border-color, transparent);
  border-image: var(--uk-theme-page-border-gradient, none) 1;
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container--boxed .tm-page {
  width: 100%;
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container--boxed[data-builder-theme-page-alignment="left"] .tm-page {
  margin-left: 0;
  margin-right: auto;
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container--boxed[data-builder-theme-page-alignment="center"] .tm-page {
  margin-left: auto;
  margin-right: auto;
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container--boxed[data-builder-theme-page-alignment="right"] .tm-page {
  margin-left: auto;
  margin-right: 0;
}

:where([data-scoped-preview-root], [data-domain-website-root]) .tm-page-container--boxed .tm-page {
  max-width: var(--uk-page-container-max-width, 1500px);
}

@media (min-width: 960px) {
  :where([data-scoped-preview-root], [data-domain-website-root]) .tm-page {
    border-width: var(--uk-theme-page-border-width, 0);
    border-top-width: var(--uk-theme-page-border-top-width, var(--uk-theme-page-border-width, 0));
  }
}

@media (min-width: 1200px) {
  :where([data-scoped-preview-root], [data-domain-website-root]) .tm-page {
    border-width: var(--uk-theme-page-border-width-large, var(--uk-theme-page-border-width, 0));
    border-top-width: var(--uk-theme-page-border-top-width, var(--uk-theme-page-border-width-large, var(--uk-theme-page-border-width, 0)));
  }
}

/* The canonical preview keeps the imported Header in normal document flow
   when overlay/pull-under are disabled. Preserve the semantic surface on the
   document root for the reserved header-height area, while leaving Section
   gradients to the Section that owns them. */
html:has([data-scoped-preview-root]),
html:has([data-domain-website-root]) {
  background-color: var(--uikit-section-default-bg, var(--page-bg)) !important;
  /* YOOtheme paints the imported surface on Sections, not on the document
     root. Keep the root color for the transparent header area, but do not
     create a second gradient origin beneath the Section handoff. */
  background-image: none !important;
  color: var(--uk-global-text-color, var(--text-main)) !important;
}

body:has([data-scoped-preview-root]),
body:has([data-domain-website-root]) {
  background-color: transparent !important;
  background-image: none !important;
}

/* Keep the host shell transparent so an imported Section remains the only
   owner of its gradient/background paint. The html surface still covers the
   reserved normal-flow header area before the first Section begins. */
body:has([data-scoped-preview-root]) .site-main,
body:has([data-domain-website-root]) .site-main {
  background-color: transparent !important;
  background-image: none !important;
}

body:has([data-scoped-preview-root]) .shop-builder-main,
body:has([data-domain-website-root]) .shop-builder-main {
  /* Match YOOtheme's transparent #tm-main. Section variants must be the
     paint owner; a main-level black surface otherwise becomes visible when
     a remove-bottom-padding section hands off to the next Section. */
  background-color: transparent !important;
  background-image: none !important;
}
  `.trim();
}

function pageLabel(
  page: BuilderLayoutKey,
  customPages: Awaited<ReturnType<typeof readBuilderCustomPages>>,
) {
  if (!isBuilderCustomPageKey(page)) return undefined;
  return customPages.find((item) => item.key === page)?.title;
}

function resolveWebsitePageKey(
  requestedPage: string,
  customPages: Awaited<ReturnType<typeof readBuilderCustomPages>>,
): BuilderLayoutKey {
  if (requestedPage === "cart") return "page:cart";
  if (requestedPage === "checkout") return "page:checkout";
  if (requestedPage === "my-account") return "page:my-account";

  const normalizedDirect = normalizeBuilderLayoutKey(requestedPage);
  if (
    normalizedDirect !== "shop" ||
    requestedPage === "shop" ||
    requestedPage === "product-single" ||
    requestedPage === "post-single" ||
    requestedPage === "product-category" ||
    requestedPage === "product-category-specific" ||
    requestedPage === "search-results" ||
    requestedPage.startsWith("page:")
  ) {
    return normalizedDirect;
  }

  return getBuilderPageKeyForTenantPath(requestedPage, customPages) ?? normalizedDirect;
}

export default async function WebsiteFrontend({
  website,
  requestedPage,
  mode,
  pageLabelOverride,
  rendererProps,
  fallbackContent,
  layoutOverride,
  dynamicItemContextOverride,
  builderIframeSelection = false,
  previewHeaderVariant,
  previewHeaderDocument,
  builderEditingContext = null,
  builderIframeDiagnostics = "minimal",
  pageNumber,
  requestProductTagSlugs,
  publicSurface = false,
  publicPreviewToken,
}: WebsiteFrontendProps) {
  await ensureWebsiteBuilderData(website.id);

  const scope = { websiteId: website.id };
  const [customPages, baseShellSettings, themeSettings] = await Promise.all([
    readBuilderCustomPages(scope),
    getBuilderShellSettings(scope),
    getBuilderThemeSettings(scope),
  ]);
  const scopedPreviewPages = customPages.map((item) => ({
    key: item.key,
    slug: item.slug,
    systemRole: item.systemRole,
  }));
  const websiteRouteSegment = getWebsiteRouteSegment(website);
  const systemRouteAliases = getNavigationRouteAliases(baseShellSettings);
  const tenantRelativeRequest = requestedPage.startsWith("/")
    ? requestedPage
    : requestedPage === websiteRouteSegment
    ? "/"
    : requestedPage.startsWith(`${websiteRouteSegment}/`)
      ? `/${requestedPage.slice(websiteRouteSegment.length + 1)}`
      : `/${requestedPage}`;
  const routeAlias = resolveNavigationRouteAlias(tenantRelativeRequest, systemRouteAliases)
    ?? resolveCommerceRouteCandidate(tenantRelativeRequest);
  const resolvedPage = routeAlias?.pageKey === "product-category" || routeAlias?.pageKey === "product-single"
    ? routeAlias.pageKey
    : resolveSystemRouteAlias(
        tenantRelativeRequest,
        systemRouteAliases.filter((alias) => alias.pageKey !== "product-category" && alias.pageKey !== "product-single"),
      ) ?? resolveWebsitePageKey(requestedPage, customPages);
  const assignedShopPage = getBuilderPageBySystemRole(customPages, "shop");
  const page = resolvedPage === "shop" && assignedShopPage ? assignedShopPage.key : resolvedPage;
  const isShopPage = resolvedPage === "shop" || assignedShopPage?.key === page;
  const deferPageDocumentToBuilder = builderIframeSelection && builderEditingContext === null;

  const commerceProjection = !deferPageDocumentToBuilder && routeAlias && (
    routeAlias.pageKey === "product-category" || routeAlias.pageKey === "product-single"
  ) ? await resolveCommerceRouteProjection({
      alias: routeAlias as CommerceRouteAlias,
      website,
      scope,
      pageNumber,
      requestProductTagSlugs,
    }) : null;
  const layout = deferPageDocumentToBuilder
    ? null
    : layoutOverride ?? commerceProjection?.layout ?? await getPublishedBuilderLayout(page, scope);
  const shopProducts = isShopPage && layout && !rendererProps?.products
    ? await getShopProducts(website)
    : undefined;
  const effectiveRendererProps = {
    ...(shopProducts ? { products: shopProducts } : {}),
    ...(commerceProjection?.rendererProps ?? {}),
    ...(rendererProps ?? {}),
  };
  const shellSettings = applyBuilderThemeSettings(baseShellSettings, themeSettings);
  const headerDocumentSettings = await getPublishedHeaderDocumentSettings(
    shellSettings,
    scope,
    themeSettings,
  );
  const languageCookie = (await cookies()).get(`website_content_language_${website.id}`)?.value;
  const activeContentLanguage = website.enabledLanguages.includes(languageCookie as never)
    ? languageCookie!
    : website.primaryLanguage;
  const localizedLayout = layout
    ? { ...layout, sections: resolveContentSections(layout.sections as never, activeContentLanguage, website.primaryLanguage) as typeof layout.sections }
    : layout;
  const resolvedMediaLayout = localizedLayout
    ? resolveBuilderMediaUrls(localizedLayout, getWordPressMediaOrigin(website))
    : localizedLayout;
  // The Builder route already owns a materialized projection and sends it to
  // its isolated iframe through the draft bridge. Materializing the published
  // layout again here delays iframe readiness and duplicates every provider
  // request before that bridge can deliver the authoritative projection.
  // Page Dynamic Content and menu-dropdown Dynamic Content are independent.
  // Start both provider graphs together so frontend requests pay the slower
  // path once rather than waiting for the page and then the Header serially.
  const [materialization, headerDropdownProjections] = await Promise.all([
    resolvedMediaLayout && (!builderIframeSelection || builderEditingContext !== null)
      ? resolvePreviewDependency(
          mode,
          "page dynamic content",
          materializeFrontendLayout(
            website,
            resolvedMediaLayout,
            dynamicItemContextOverride ?? commerceProjection?.dynamicContext,
            activeContentLanguage,
          ),
          null,
        )
      : Promise.resolve(null),
    resolvePreviewDependency(
      mode,
      "header dropdown content",
      resolveHeaderDropdownProjections(shellSettings, website),
      {},
    ),
  ]);
  const renderLayout = materialization?.renderLayout ?? resolvedMediaLayout;
  const effectiveFallbackContent = fallbackContent ?? (
    isShopPage ? <DefaultShopSurface website={website} /> : undefined
  );
  materialization?.diagnostics
    .filter((diagnostic) => diagnostic.status === "fallback")
    .forEach((diagnostic) => {
      console.warn("[dynamic-content] storefront fallback", diagnostic);
    });

  const hasVisibleLayout = renderLayout?.sections?.some((section) => section.visible);
  // A newly created page can have a complete local Builder draft before its
  // first publish. The iframe must still mount the canonical renderer so it
  // can receive that draft snapshot; returning the not-found shell here would
  // prevent StorefrontBuilderRenderer's draft bridge from ever mounting.
  const mountDraftPreview = builderIframeSelection && !hasVisibleLayout && !effectiveFallbackContent;
  const draftPreviewLayout: BuilderLayout = {
    version: 1,
    key: page,
    page,
    targetType: "page",
    sections: [],
    updatedAt: new Date(0).toISOString(),
  };

  if (!hasVisibleLayout && !effectiveFallbackContent && !mountDraftPreview) {
    return (
      <main className="page">
        <h1 className="page-title">Page not found</h1>
        <p className="page-subtitle">
          This website does not have a published layout for this page yet.
        </p>
      </main>
    );
  }

  const isPreview = mode === "preview";
  const isTenantPath = mode === "tenant-path";
  const websiteLinkProjection: WebsiteLinkProjection = {
    mode: builderIframeSelection ? "builder" : mode,
    context: {
      websiteId: websiteRouteSegment,
      pages: scopedPreviewPages,
      systemRouteAliases,
      globalStarterId: publicPreviewToken,
    },
  };
  const rendererWebsite = publicSurface ? toPublicWebsite(website) : website;

  return (
    <div className={builderGlobalVisibilityClassName({
      desktop: shellSettings.visibilityDesktop,
      tablet: shellSettings.visibilityTablet,
      mobile: shellSettings.visibilityMobile,
    })} data-scoped-preview-root={isPreview ? "" : undefined} data-domain-website-root={!isPreview ? "" : undefined} data-tenant-website-root={isTenantPath ? websiteRouteSegment : undefined} data-builder-runtime-deferred="true">
      <WebPagesFontLoader settings={shellSettings} />
      {builderIframeSelection ? <BuilderIframeSelectionBridge diagnostics={builderIframeDiagnostics} /> : null}
      {(isPreview || isTenantPath) && (
        <ScopedPreviewLinkRouter
          websiteId={websiteRouteSegment}
          pages={scopedPreviewPages}
          systemRouteAliases={systemRouteAliases}
          globalStarterId={publicPreviewToken}
          mode={builderIframeSelection ? "builder" : isTenantPath ? "tenant-path" : "preview"}
        />
      )}
      <style
        data-builder-preview-shell
        dangerouslySetInnerHTML={{ __html: scopedShellCss(shellSettings) }}
      />
      <BuilderDocumentRuntime>
        <div
          className={shellSettings.themePageLayout === "boxed" ? "tm-page-container tm-page-container--boxed tm-page-margin-top tm-page-margin-bottom" : "tm-page-container tm-page-container--full"}
          data-builder-theme-page-container={themeSettings.active ? themeSettings.themeId ?? "active" : undefined}
          data-builder-theme-page-alignment={shellSettings.themePageContainerAlignment ?? undefined}
        >
          <div className="tm-page">
            <HeaderShell
              layoutOverride={shellSettings.headerLayout}
              shellSettingsOverride={shellSettings}
              scopedPreviewWebsiteId={isPreview ? websiteRouteSegment : undefined}
              scopedPreviewPage={page}
              scopedPreviewPages={scopedPreviewPages}
              scopedPreviewGlobalStarterId={publicPreviewToken}
              hideSaaSEntry={!isPreview}
              website={website}
              activeContentLanguage={activeContentLanguage}
              builderInteractionIdentity={builderIframeSelection}
              builderPreviewMode={builderIframeSelection}
              builderDraftPreview={builderIframeSelection}
              previewHeaderVariant={previewHeaderVariant}
              previewHeaderDocument={previewHeaderDocument}
              tenantPathMode={isTenantPath}
              themeSettingsOverride={themeSettings as BuilderThemeSettings}
              dropdownProjectionsOverride={headerDropdownProjections}
            />
            {renderLayout && hasVisibleLayout || mountDraftPreview ? (
              <StorefrontBuilderRenderer
                layout={renderLayout ?? draftPreviewLayout}
                page={page}
                pageLabel={pageLabelOverride ?? commerceProjection?.pageLabel ?? pageLabel(page, customPages)}
                website={rendererWebsite}
                headerOverlay={headerDocumentSettings.overlay}
                {...effectiveRendererProps}
                builderInteractionIdentity={builderIframeSelection || effectiveRendererProps.builderInteractionIdentity}
                shellSettings={shellSettings}
                documentRuntimeOwnedExternally
                websiteLinkProjection={websiteLinkProjection}
              />
            ) : (
              effectiveFallbackContent
            )}
            <FooterShell
              website={website}
              publicSurface={publicSurface}
              activeContentLanguage={activeContentLanguage}
              builderInteractionIdentity={builderIframeSelection}
              shellSettingsOverride={shellSettings}
              documentRuntimeOwnedExternally
              websiteLinkProjection={websiteLinkProjection}
            />
          </div>
        </div>
      </BuilderDocumentRuntime>
      {website.status !== "active" && (
        <div className="webpages-draft-branding"><Sparkles size={14} /> Created with <strong>WebPages</strong></div>
      )}
    </div>
  );
}
