import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import MyWebsitesContent from "@/components/saas/MyWebsitesContent";
import { getCurrentUser } from "@/lib/auth";
import { loginRedirectFor } from "@/lib/saasRoutes";

export const dynamic = "force-dynamic";

export default async function WebsitesPage() {
  const user = await getCurrentUser(await cookies());

  if (!user) {
    redirect(loginRedirectFor("/app/websites"));
  }

  return <MyWebsitesContent user={user} />;
}
