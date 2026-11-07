import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import "./globals.css";
// Force HMR reload for category layout alignment styling modifications

import { getThemeSettings, presetMap } from "../lib/themeSettings";
import { CartProvider } from "../components/CartProvider";
import { ToastProvider } from "../components/ToastProvider";
import { ThemeProvider } from "../components/ThemeProvider";
import { WishlistProvider } from "../components/WishlistProvider";
import MiniCart from "../components/MiniCart";
import HeaderShell from "../components/HeaderShell";
import FooterShell from "../components/FooterShell";
import SearchProvider from "../components/SearchProvider";
import RecentlyViewedProvider from "../components/RecentlyViewedProvider";
import FrontendAdminBar from "../components/FrontendAdminBar";
import ProductCategoryFilterProvider from "../components/ProductCategoryFilterProvider";
import RootHeaderVisibility from "../components/RootHeaderVisibility";
import RootFooterVisibility from "../components/RootFooterVisibility";
import { getBuilderShellSettings } from "../lib/builderShell";
import {
  resolveBuilderSpacing,
  type BuilderSpacingContext,
} from "../lib/builderSpacing";
import { normalizeButtonStyleFields } from "../lib/builderButtons";
import { getUikitGlobalsCssVars } from "../lib/uikitGlobals";
import {
  getWebsiteByDomainHost,
  getWebsiteByIdOrSlug,
  getWebsiteRouteSegment,
  readWebsites,
} from "../lib/websites";
import { builderGlobalVisibilityClassName } from "../lib/builderVisualStyle";
import { classifyRouteSurface } from "../lib/routeSurface";
import StorefrontNavigationLoading from "../components/StorefrontNavigationLoading";
import SaaSI18nProvider from "../components/i18n/SaaSI18nProvider";
import { getCurrentUser } from "../lib/auth";

export const metadata: Metadata = {
  title: "Webpages Store",
  description:
    "Headless WooCommerce store powered by WordPress + GraphQL + Next.js",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const requestHeaders = await headers();
  const pathname = requestHeaders.get("x-current-path") ?? "/";
  const host = requestHeaders.get("host");
  const pathTenantSlug = pathname.match(/^\/([^/]+)/)?.[1];
  const isWorkspacePath = ["app", "admin", "login", "register", "account", "dashboard"].includes(
    pathTenantSlug ?? "",
  );
  const scopedWebsiteId = pathname.match(
    /^\/app\/websites\/([^/]+)\/(?:builder|preview)(?:\/|$)/,
  )?.[1];
  const [domainWebsite, pathTenantCandidate, scopedWebsiteCandidate, routingWebsites] = await Promise.all([
    getWebsiteByDomainHost(host),
    pathTenantSlug && !isWorkspacePath ? getWebsiteByIdOrSlug(pathTenantSlug) : null,
    scopedWebsiteId ? getWebsiteByIdOrSlug(scopedWebsiteId) : null,
    readWebsites(),
  ]);
  const pathTenantWebsite =
    pathTenantCandidate?.slug === pathTenantSlug ? pathTenantCandidate : null;
  const scopedWebsite = scopedWebsiteCandidate;
  // Public routing metadata keeps retained client layouts isolated on tenant navigation.
  const tenantSlugs = routingWebsites.map((website) => website.slug);
  const surface = classifyRouteSurface(pathname, {
    tenantStorefront: Boolean(domainWebsite || pathTenantWebsite),
  });
  const isWorkspaceRequest = !["platform-public", "tenant-storefront"].includes(surface);
  // A tenant request owns the entire Global Styles surface. Do not load the
  // root ACF/theme settings as a fallback: incomplete tenant shell settings
  // must resolve through canonical WebPages/UIkit defaults instead.
  const styleWebsite = domainWebsite ?? pathTenantWebsite ?? scopedWebsite;
  const styleScope = styleWebsite ? { websiteId: styleWebsite.id } : {};
  const [themeSettingsRaw, shellSettings] = await Promise.all([
    styleWebsite || (isWorkspaceRequest && surface !== "customer-management")
      ? Promise.resolve<Record<string, any>>({})
      : getThemeSettings(),
    getBuilderShellSettings(styleScope),
  ]);
  const isDomainWebsiteRequest = Boolean(domainWebsite || pathTenantWebsite);
  // Tenant preview is rendered inside the authenticated /app route, but it
  // is still a storefront surface and must retain the frontend Builder bar.
  // Keep the SaaS workspace chrome hidden while allowing FrontendAdminBar to
  // resolve the scoped tenant from its preview path.
  const isTenantPreviewRequest = surface === "preview";
  const platformUser = await getCurrentUser(await cookies());

  // All ACF options from WordPress (via webpagesThemeSettingsRaw)
  const settings = (themeSettingsRaw || {}) as Record<string, any>;

  // Prioritize React shellSettings for storefrontPreset, falling back to ACF settings
  const storefrontPreset = String(shellSettings.storefrontPreset || settings.storefrontPreset || "minimal");

  // Get active design tokens for this preset
  const chosenTokens = presetMap[storefrontPreset] || presetMap["minimal"];

  // Prioritize brand colors from React shellSettings, falling back to ACF options
  const primaryColor = shellSettings.primaryColor || settings.primary_color || null;
  const accentColor = shellSettings.accentColor || settings.accent_color || null;

  // Enrich chosen preset tokens with active brand colors
  const designTokens = {
    ...chosenTokens,
    ...(primaryColor
      ? {
          "--color-primary": primaryColor,
          "--primary-strong": primaryColor,
        }
      : {}),
    ...(accentColor
      ? {
          "--color-accent": accentColor,
          "--accent": accentColor,
          "--accent-strong": accentColor,
          "--price-border": accentColor,
          "--price-color": accentColor,
        }
      : {}),
  } as Record<string, string>;

  const designTokensCss = Object.entries(designTokens)
    .map(([key, value]) => `${key}: ${value};`)
    .join("\n  ");
  const uikitGlobalsCss = Object.entries(getUikitGlobalsCssVars(shellSettings, settings))
    .map(([key, value]) => `${key}: ${value};`)
    .join("\n  ");

  const getCssValue = (value: unknown, fallback: string): string => {
    if (value === undefined || value === null) return fallback;
    const raw = String(value).trim();
    return raw || fallback;
  };

  const toCssSize = (value: unknown, fallback: string): string => {
    if (value === undefined || value === null) return fallback;
    const raw = String(value).trim();
    if (!raw) return fallback;
    // If it's a pure number, treat as px, otherwise trust the unit the user typed
    return /^\d+(\.\d+)?$/.test(raw) ? `${raw}px` : raw;
  };

  const normalizeAspectRatio = (
    value: unknown,
    fallback: string
  ): string => {
    if (value === undefined || value === null) return fallback;
    const raw = String(value).trim();
    if (!raw) return fallback;

    // Accept formats like "4/3", "16:9", "3-2"
    const match = raw.match(/^(\d+)\s*[/:-]\s*(\d+)$/);
    if (match) {
      return `${match[1]} / ${match[2]}`;
    }

    // Otherwise trust what user typed (e.g. "auto", "1 / 1")
    return raw;
  };

  const normalizeObjectFit = (
    value: unknown,
    fallback: string
  ): string => {
    if (value === undefined || value === null) return fallback;
    const raw = String(value).trim();
    if (!raw) return fallback;

    const lower = raw.toLowerCase();
    // Only allow valid CSS object-fit values
    if (
      lower === "contain" ||
      lower === "cover" ||
      lower === "fill" ||
      lower === "none" ||
      lower === "scale-down"
    ) {
      return lower;
    }

    return fallback;
  };

  const hasSettingValue = (value: unknown): boolean => {
    return value !== undefined && value !== null && String(value).trim() !== "";
  };

  const optionalCssVar = (name: string, value: unknown): string => {
    return hasSettingValue(value) ? `  ${name}: ${String(value).trim()};` : "";
  };

  // Product card look
  const productCardRadius = toCssSize(
    shellSettings.productCardRadius || settings.product_card_radius,
    designTokens["--radius-lg"] ?? "10px"
  );

  const sectionSpacingToCss = (
    value: string | undefined,
    context: BuilderSpacingContext,
  ) => resolveBuilderSpacing(value, context).css;
  const productCardBg = getCssValue(
    shellSettings.productCardBg || settings.product_card_background,
    designTokens["--product-card-bg"] ?? "#ffffff"
  );
  const productCardShadow = getCssValue(
    shellSettings.productCardShadow || settings.product_card_shadow,
    designTokens["--shadow-sm"] ?? "0 0 0 rgba(15, 23, 42, 0)"
  );
  const productCardShadowHover = getCssValue(
    shellSettings.productCardShadowHover || settings.product_card_shadow_hover,
    designTokens["--shadow-lg"] ?? "0 18px 40px rgba(15, 23, 42, 0.14)"
  );

  // Product card sizing
  const productCardMinHeight = toCssSize(
    shellSettings.productCardMinHeight || settings.product_card_height,
    "0px"
  );
  const productCardMaxWidth = toCssSize(
    shellSettings.productCardMaxWidth || settings.product_card_width,
    "100%"
  );

  // Product image sizing
  const productImageWidth = toCssSize(
    shellSettings.productImageWidth || settings.product_image_width,
    "100%"
  );
  const productImageHeight = toCssSize(
    shellSettings.productImageHeight || settings.product_image_height,
    "260px"
  );
  const productImageMaxWidth = toCssSize(
    shellSettings.productImageMaxWidth || settings.product_image_max_width,
    "100%"
  );
  const productImageMaxHeight = toCssSize(
    shellSettings.productImageMaxHeight || settings.product_image_max_height,
    "100%"
  );
  const productImageAspectRatio = normalizeAspectRatio(
    shellSettings.productImageAspectRatio || settings.product_image_aspect_ratio,
    "auto"
  );

  const productImageNoPadding =
    shellSettings.productImageNoPadding === true ||
    (shellSettings.productImageNoPadding === undefined && (
      settings.product_image_no_padding === true ||
      settings.product_image_no_padding === 1 ||
      settings.product_image_no_padding === "1" ||
      settings.disable_image_padding === true ||
      settings.disable_image_padding === 1 ||
      settings.disable_image_padding === "1"
    ));

  const productImagePadding = toCssSize(
    shellSettings.productImagePadding || (productImageNoPadding ? "0px" : null),
    "clamp(22px, 2.4vw, 36px)"
  );

  const productImageObjectFit = normalizeObjectFit(
    shellSettings.productImageObjectFit ||
      settings.product_image_fit ||
      settings.product_image_object_fit ||
      settings.image_fit_mode ||
      settings.product_image_mode,
    productImageNoPadding ? "cover" : "contain"
  );

  const buttonStyle = normalizeButtonStyleFields(shellSettings, {
    buttonBg: primaryColor || settings.primary_color || "#111111",
    buttonHoverBg: primaryColor || settings.primary_color || "#111111",
  });
  const buttonBorderRadius = toCssSize(buttonStyle.buttonBorderRadius, "999px");
  const buttonBorderWidth = toCssSize(buttonStyle.buttonBorderWidth, "0px");
  const buttonPaddingY = toCssSize(buttonStyle.buttonPaddingY, "11px");
  const buttonPaddingX = toCssSize(buttonStyle.buttonPaddingX, "18px");
  const buttonHoverEffect = buttonStyle.buttonHoverEffect || "lift";
  const buttonHoverTransform =
    buttonHoverEffect === "lift"
      ? "translateY(-2px)"
      : buttonHoverEffect === "grow"
        ? "scale(1.04)"
        : "none";
  const buttonHoverShadow =
    buttonHoverEffect === "lift" ? "0 16px 34px rgba(17, 17, 17, 0.16)" : "none";

  const explicitWordPressProductVars = [
    optionalCssVar("--wp-product-card-bg", settings.product_card_background),
    optionalCssVar("--wp-product-card-shadow", settings.product_card_shadow),
    optionalCssVar(
      "--wp-product-card-shadow-hover",
      settings.product_card_shadow_hover
    ),
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <html lang="en" suppressHydrationWarning>
      <body
        className={`body-root ${
          !isDomainWebsiteRequest
            ? builderGlobalVisibilityClassName({
                desktop: shellSettings.visibilityDesktop,
                tablet: shellSettings.visibilityTablet,
                mobile: shellSettings.visibilityMobile,
              })
            : ""
        } ${productImageNoPadding ? "shop-image-padding--none" : ""}`}
        data-storefront-preset={storefrontPreset}
        suppressHydrationWarning
      >
        {/* Theme-driven CSS variables for product cards and images */}
        <style
          dangerouslySetInnerHTML={{
            __html: `
:root {
  ${designTokensCss}
  ${uikitGlobalsCss}

  --button-bg: ${buttonStyle.buttonBg};
  --button-text-color: ${buttonStyle.buttonTextColor};
  --button-radius: ${buttonBorderRadius};
  --button-border-width: ${buttonBorderWidth};
  --button-border-color: ${buttonStyle.buttonBorderColor};
  --button-padding-y: ${buttonPaddingY};
  --button-padding-x: ${buttonPaddingX};
  --button-font-weight: ${buttonStyle.buttonFontWeight};
  --button-letter-spacing: ${buttonStyle.buttonLetterSpacing};
  --button-hover-bg: ${buttonStyle.buttonHoverBg};
  --button-hover-text-color: ${buttonStyle.buttonHoverTextColor};
  --button-hover-border-color: ${buttonStyle.buttonHoverBorderColor};
  --button-hover-transform: ${buttonHoverTransform};
  --button-hover-shadow: ${buttonHoverShadow};

  --product-card-radius: ${productCardRadius};
  --product-card-bg: ${productCardBg};
  --product-card-shadow: ${productCardShadow};
  --product-card-shadow-hover: ${productCardShadowHover};

  --product-card-min-height: ${productCardMinHeight};
  --product-card-max-width: ${productCardMaxWidth};

  --product-image-width: ${productImageWidth};
  --product-image-height: ${productImageHeight};
  --product-image-max-width: ${productImageMaxWidth};
  --product-image-max-height: ${productImageMaxHeight};
  --product-image-object-fit: ${productImageObjectFit};
  --product-image-aspect-ratio: ${productImageAspectRatio};
  --product-image-padding: ${productImagePadding};
  --builder-global-section-padding-top: ${sectionSpacingToCss(shellSettings.sectionPaddingTop, "sectionPadding")};
  --builder-global-section-padding-bottom: ${sectionSpacingToCss(shellSettings.sectionPaddingBottom, "sectionPadding")};
  --builder-global-section-margin-top: ${sectionSpacingToCss(shellSettings.sectionMarginTop, "sectionMargin")};
  --builder-global-section-margin-bottom: ${sectionSpacingToCss(shellSettings.sectionMarginBottom, "sectionMargin")};
  --builder-global-row-padding-top: ${sectionSpacingToCss(shellSettings.rowPaddingTop, "rowPadding")};
  --builder-global-row-padding-bottom: ${sectionSpacingToCss(shellSettings.rowPaddingBottom, "rowPadding")};
  --builder-global-row-margin-top: ${sectionSpacingToCss(shellSettings.rowMarginTop, "rowMargin")};
  --builder-global-row-margin-bottom: ${sectionSpacingToCss(shellSettings.rowMarginBottom, "rowMargin")};
  --builder-global-row-gap: ${sectionSpacingToCss(shellSettings.rowGap, "rowGap")};
  --builder-global-column-gap: ${sectionSpacingToCss(shellSettings.columnGap, "columnGap")};
  --builder-global-element-padding-top: ${sectionSpacingToCss(shellSettings.elementPaddingTop, "elementPadding")};
  --builder-global-element-padding-right: ${sectionSpacingToCss(shellSettings.elementPaddingRight, "elementPadding")};
  --builder-global-element-padding-bottom: ${sectionSpacingToCss(shellSettings.elementPaddingBottom, "elementPadding")};
  --builder-global-element-padding-left: ${sectionSpacingToCss(shellSettings.elementPaddingLeft, "elementPadding")};
  --builder-global-element-margin-top: ${sectionSpacingToCss(shellSettings.elementMarginTop, "elementMargin")};
  --builder-global-element-margin-right: ${sectionSpacingToCss(shellSettings.elementMarginRight, "elementMargin")};
  --builder-global-element-margin-bottom: ${sectionSpacingToCss(shellSettings.elementMarginBottom, "elementMargin")};
  --builder-global-element-margin-left: ${sectionSpacingToCss(shellSettings.elementMarginLeft, "elementMargin")};
${explicitWordPressProductVars}
}
            `.trim(),
          }}
        />

        <ThemeProvider>
          <ToastProvider>
            <CartProvider>
              <WishlistProvider>
                <SearchProvider>
                  <ProductCategoryFilterProvider>
                   <RecentlyViewedProvider>
                  {/* Root layouts are retained across navigation; the header can
                      switch to interface language after entering /app or /admin. */}
                    <SaaSI18nProvider
                      key={platformUser?.id ?? "anonymous"}
                      userLocale={platformUser?.language}
                      persistForUser={Boolean(platformUser)}
                    >
                      {!isDomainWebsiteRequest && (
                        <RootHeaderVisibility initialPathname={pathname} tenantSlugs={tenantSlugs}>
                          <HeaderShell layoutOverride={shellSettings.headerLayout} />
                        </RootHeaderVisibility>
                      )}
                      <main className="site-main" suppressHydrationWarning>{children}</main>
                    </SaaSI18nProvider>
                  <StorefrontNavigationLoading />

                  {(!isWorkspaceRequest || isTenantPreviewRequest) && (
                    <>
                      <FrontendAdminBar
                        domainWebsite={
                          (domainWebsite ?? pathTenantWebsite)
                            ? {
                                ownerId: (domainWebsite ?? pathTenantWebsite)!.ownerId,
                                routeSegment: getWebsiteRouteSegment((domainWebsite ?? pathTenantWebsite)!),
                              }
                            : undefined
                        }
                      />
                      <MiniCart />
                    </>
                  )}

                  {!isDomainWebsiteRequest && (
                    <RootFooterVisibility initialPathname={pathname} tenantSlugs={tenantSlugs}>
                      <FooterShell />
                    </RootFooterVisibility>
                  )}
                  </RecentlyViewedProvider>
                  </ProductCategoryFilterProvider>
                </SearchProvider>
              </WishlistProvider>
            </CartProvider>
          </ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
