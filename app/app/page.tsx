import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import MyWebsitesContent from "@/components/saas/MyWebsitesContent";
import { getCurrentUser } from "@/lib/auth";
import { loginRedirectFor } from "@/lib/saasRoutes";

export const dynamic = "force-dynamic";

type AppPageProps = {
  searchParams?: Promise<{ registered?: string }>;
};

export default async function AppPage({ searchParams }: AppPageProps) {
  const user = await getCurrentUser(await cookies());
  const params = await searchParams;

  if (!user) {
    redirect(loginRedirectFor("/app"));
  }

  return (
    <MyWebsitesContent
      user={user}
      registered={params?.registered === "1"}
      showAccountSummary
    />
  );
}
