import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, isSaaSAdmin } from "@/lib/auth";
import { findSubscriptionPackageById } from "@/lib/subscriptions";
import {
  activateWebsite,
  addWebsiteDomain,
  canAccessWebsiteBuilder,
  getWebsiteByIdOrSlug,
  isWebsitePreparing,
  setWebsitePrimaryDomain,
} from "@/lib/websites";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ websiteId: string }> }) {
  const user = await getCurrentUser(request.cookies);
  if (!user) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const website = await getWebsiteByIdOrSlug((await params).websiteId);
  if (!website || !canAccessWebsiteBuilder(user, website)) return NextResponse.json({ error: "Website not found." }, { status: 404 });
  if (isWebsitePreparing(website) && !isSaaSAdmin(user)) {
    return NextResponse.json({ error: "This website is still being prepared." }, { status: 409 });
  }
  const body = await request.json() as { packageId?: string; domainMode?: string; domain?: string };
  const selectedPackage = body.packageId ? await findSubscriptionPackageById(body.packageId) : null;
  if (!selectedPackage?.isActive) return NextResponse.json({ error: "Choose an active subscription." }, { status: 400 });

  const platformSubdomain = `${website.slug}.webpages.am`;
  const requestedDomain = body.domainMode === "subdomain" ? platformSubdomain : String(body.domain ?? "").trim();
  if (!requestedDomain) return NextResponse.json({ error: "Choose or enter a domain." }, { status: 400 });

  for (const domain of [requestedDomain, platformSubdomain]) {
    if (website.domains.includes(domain.toLowerCase())) continue;
    const domainResult = await addWebsiteDomain({ websiteId: website.id, domain });
    if ("error" in domainResult) return NextResponse.json({ error: domainResult.error }, { status: 400 });
  }

  const primaryDomain = await setWebsitePrimaryDomain({ websiteId: website.id, domain: requestedDomain });
  if ("error" in primaryDomain) {
    return NextResponse.json({ error: primaryDomain.error }, { status: 400 });
  }

  const activation = await activateWebsite({
    websiteId: website.id,
    plan: {
      packageId: selectedPackage.id,
      packageName: selectedPackage.name,
      packageType: selectedPackage.type,
      priceText: selectedPackage.priceText,
    },
  });
  if ("error" in activation) {
    return NextResponse.json({ error: activation.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, domain: requestedDomain });
}
