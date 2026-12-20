import { cookies } from "next/headers";
import crypto from "node:crypto";
import { redirect } from "next/navigation";
import SaaSShell from "@/components/saas/SaaSShell";
import WebsiteCreationWizard from "@/components/saas/WebsiteCreationWizard";
import { getCurrentUser } from "@/lib/auth";
import { createWebsite, validateWebsiteInput } from "@/lib/websites";
import { loginRedirectFor } from "@/lib/saasRoutes";
import { starterWebsiteLibrary } from "@/lib/starterWebsites";
import { isGlobalStarterId, isStarterSelectionId, listPublicGlobalStarters } from "@/lib/globalStarters";
import { saveOnboardingLogo } from "@/lib/onboardingUploads";
import { T } from "@/components/i18n/LanguageProvider";

export const dynamic = "force-dynamic";

const STARTER_SELECTION_FALLBACK = "/templates#templates-static";

export type WebsiteCreationResult =
  | { ok: true; websiteId: string; websiteSlug: string; redirectTo: string }
  | { ok: false; error: string };

async function createWebsiteAction(formData: FormData): Promise<WebsiteCreationResult> {
  "use server";
  const user = await getCurrentUser(await cookies());
  if (!user) return { ok: false, error: "Your session expired. Sign in and try again." };

  const name = String(formData.get("name") ?? "");
  const suggestedSlug = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 52);
  const parsed = validateWebsiteInput({ name, slug: suggestedSlug.length >= 3 ? suggestedSlug : `site-${Date.now().toString(36)}` });
  if ("error" in parsed) return { ok: false, error: String(parsed.error ?? "Invalid website details") };

  const starterValue = formData.get("starterId");
  if (!isStarterSelectionId(starterValue)) {
    return { ok: false, error: "Choose a valid starter before creating your website." };
  }
  const starterId = starterValue;
  const websiteType = starterId === "blank"
    ? String(formData.get("websiteType") ?? "business")
    : undefined;
  const logo = formData.get("logo");
  const logoResult = await saveOnboardingLogo(logo instanceof File ? logo : null);
  if ("error" in logoResult) return { ok: false, error: String(logoResult.error ?? "Logo upload failed") };

  const result = await createWebsite({
    ownerId: user.id,
    ...parsed,
    type: websiteType === "e-commerce" ? "e-commerce" : "business",
    starterId,
    companyName: String(formData.get("companyName") ?? ""),
    personName: String(formData.get("personName") ?? ""),
    description: String(formData.get("description") ?? ""),
    logoUrl: logoResult.logoUrl,
    contactPhone: String(formData.get("phone") ?? ""),
    contactEmail: String(formData.get("contactEmail") ?? ""),
    socialLinks: String(formData.get("socialLinks") ?? ""),
    creationRequestId: String(formData.get("creationRequestId") ?? ""),
  });
  if ("error" in result) return { ok: false, error: String(result.error ?? "Website creation failed") };

  const redirectTo = "/app";
  return {
    ok: true,
    websiteId: result.website.id,
    websiteSlug: result.website.slug,
    redirectTo,
  };
}

export default async function NewWebsitePage({ searchParams }: { searchParams?: Promise<{ error?: string; starterId?: string }> }) {
  const params = await searchParams;
  const requestedStarterId = params?.starterId;
  if (!requestedStarterId || !isStarterSelectionId(requestedStarterId)) {
    redirect(STARTER_SELECTION_FALLBACK);
  }
  const selectedStarter = starterWebsiteLibrary.find((item) => item.id === requestedStarterId)
    ?? (isGlobalStarterId(requestedStarterId)
      ? (await listPublicGlobalStarters()).find((item) => item.id === requestedStarterId)
      : undefined);
  if (!selectedStarter) redirect(STARTER_SELECTION_FALLBACK);
  const user = await getCurrentUser(await cookies());
  if (!user) {
    const destination = `/app/websites/new?starterId=${encodeURIComponent(requestedStarterId)}`;
    redirect(loginRedirectFor(destination));
  }
  return (
    <SaaSShell user={user} title={<T k="wizard.title" />}>
      <WebsiteCreationWizard
        action={createWebsiteAction}
        creationRequestId={crypto.randomUUID()}
        error={params?.error}
        selectedStarter={{
          id: selectedStarter.id,
          name: selectedStarter.name,
          description: selectedStarter.description,
          preview: selectedStarter.preview,
        }}
        blankTypeChoice={requestedStarterId === "blank"}
      />
    </SaaSShell>
  );
}
