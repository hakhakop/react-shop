import {
  readBuilderCustomPages,
  readBuilderLayoutStore,
} from "@/lib/builderLayouts";
import { getWebsiteRouteSegment, type SaaSWebsite } from "@/lib/websites";
import {
  getDefaultWebsiteBuilderPageKey,
  scopedPreviewHref,
  resolveWebsiteStorefrontHref,
  scopedBuilderHref,
  type WebsiteBuilderPages,
} from "@/lib/websiteBuilderLinks";
import {
  getPreviewActivePathForPageKey,
  resolveTenantPathHref,
} from "@/lib/scopedPreviewLinks";

type WebsiteLinkTarget =
  | string
  | Pick<SaaSWebsite, "id" | "slug" | "primaryDomain" | "status">;

function resolveWebsiteLinkTarget(target: WebsiteLinkTarget) {
  if (typeof target === "string") {
    return {
      websiteId: target,
      routeSegment: target,
      primaryDomain: undefined,
      status: undefined,
    };
  }

  return {
    websiteId: target.id,
    routeSegment: getWebsiteRouteSegment(target),
    primaryDomain: target.primaryDomain,
    status: target.status,
  };
}

async function getDefaultWebsitePageKey(websiteId: string) {
  const scope = { websiteId };
  const [store, pages] = await Promise.all([
    readBuilderLayoutStore(scope),
    readBuilderCustomPages(scope),
  ]);
  const builderPages: WebsiteBuilderPages = {
    pages,
    publishedKeys: Object.keys(store),
  };

  return getDefaultWebsiteBuilderPageKey(builderPages);
}

export async function getDefaultWebsiteBuilderHref(target: WebsiteLinkTarget) {
  const { websiteId, routeSegment } = resolveWebsiteLinkTarget(target);
  return scopedBuilderHref(routeSegment, await getDefaultWebsitePageKey(websiteId));
}

export async function getDefaultWebsiteBuilderLinks(target: WebsiteLinkTarget) {
  const {
    websiteId,
    routeSegment,
    primaryDomain,
    status,
  } = resolveWebsiteLinkTarget(target);
  const pageKey = await getDefaultWebsitePageKey(websiteId);
  const previewPath = getPreviewActivePathForPageKey(pageKey as import("@/lib/builderLayouts").BuilderLayoutKey);
  const internalPreviewHref = scopedPreviewHref(routeSegment, pageKey);

  return {
    builderHref: scopedBuilderHref(routeSegment, pageKey),
    previewHref: status === "active" && primaryDomain
      ? resolveWebsiteStorefrontHref(
          previewPath,
          primaryDomain,
          resolveTenantPathHref(previewPath, routeSegment),
        ) ?? internalPreviewHref
      : internalPreviewHref,
  };
}
