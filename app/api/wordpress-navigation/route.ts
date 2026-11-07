import { NextRequest, NextResponse } from "next/server";
import { parsePortableNavigationPackage } from "@/lib/navigationPackage";
import {
  previewWordPressNavigationInstall,
  materializeAssignedWordPressPages,
  retrieveWordPressNavigationPackages,
  WORDPRESS_MENU_WRITE_LIMITATION,
} from "@/lib/wordpressNavigation.server";
import { getAuthorizedWebsiteBuilderScope } from "@/lib/websiteBuilderAccess";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const access = await getAuthorizedWebsiteBuilderScope(request);
  if ("error" in access) return access.error;
  try {
    const packages = await retrieveWordPressNavigationPackages("website" in access ? access.website : undefined);
    return NextResponse.json({
      packages,
      writeCapability: { available: false, reason: WORDPRESS_MENU_WRITE_LIMITATION },
    });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "WordPress navigation retrieval failed.",
      writeCapability: { available: false, reason: WORDPRESS_MENU_WRITE_LIMITATION },
    }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const access = await getAuthorizedWebsiteBuilderScope(request);
  if ("error" in access) return access.error;
  try {
    const body = await request.json() as { package?: unknown; installAssignedPages?: boolean };
    const packageValue = parsePortableNavigationPackage(body.package);
    if (body.installAssignedPages) {
      const pages = await materializeAssignedWordPressPages(packageValue, access.scope);
      return NextResponse.json({ pages });
    }
    const preview = await previewWordPressNavigationInstall(
      packageValue,
      "website" in access ? access.website : undefined,
    );
    return NextResponse.json({
      preview,
      writeCapability: { available: false, reason: WORDPRESS_MENU_WRITE_LIMITATION },
    });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Navigation package preview failed.",
    }, { status: 400 });
  }
}
