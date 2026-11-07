/** Presentation policy only; authentication and tenant ownership stay in route handlers. */
export type RouteSurface =
  | "platform-public"
  | "customer-management"
  | "admin"
  | "builder"
  | "preview"
  | "operator"
  | "authentication"
  | "tenant-storefront"
  | "customer-isolated";

export function classifyRouteSurface(
  pathname: string,
  { tenantStorefront = false, tenantSlugs = [] }: { tenantStorefront?: boolean; tenantSlugs?: readonly string[] } = {},
): RouteSurface {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (/^\/app\/websites\/[^/]+\/builder(?:\/|$)/.test(path)) return "builder";
  if (/^\/app\/websites\/[^/]+\/preview(?:\/|$)/.test(path)) return "preview";
  if (/^\/admin(?:\/|$)/.test(path)) return "admin";
  if (/^\/dashboard(?:\/|$)/.test(path) || /^\/dashboard-/.test(path)) return "operator";
  if (/^\/(?:login|register)(?:\/|$)/.test(path)) return "authentication";
  // Reserved root website settings belong to the super-admin editing surface.
  if (/^\/app\/websites\/(?:root|root-website)\/settings$/i.test(path)) return "operator";
  if (tenantStorefront || tenantSlugs.includes(path.split("/")[1])) return "tenant-storefront";
  if (
    path === "/app" || path === "/app/settings" || path === "/app/websites" ||
    path === "/app/websites/new" || /^\/app\/websites\/[^/]+\/settings$/.test(path)
  ) return "customer-management";
  // New /app routes must opt into ordinary customer presentation explicitly.
  if (/^\/app(?:\/|$)/.test(path)) return "customer-isolated";
  return "platform-public";
}

export function usesPlatformHeader(surface: RouteSurface) {
  return surface === "platform-public" || surface === "customer-management" || surface === "admin";
}

export function usesPlatformFooter(surface: RouteSurface) {
  return surface === "platform-public";
}
