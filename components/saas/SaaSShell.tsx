import { headers } from "next/headers";
import { classifyRouteSurface } from "@/lib/routeSurface";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import LogoutButton from "@/components/auth/LogoutButton";
import ThemeToggle from "@/components/ThemeToggle";
import LanguageSwitcher from "@/components/i18n/LanguageSwitcher";
import SaaSI18nProvider from "@/components/i18n/SaaSI18nProvider";
import { T } from "@/components/i18n/LanguageProvider";
import { isSaaSAdmin, isSaaSSuperAdmin, type PublicSaaSUser } from "@/lib/authRoles";
import { getAdminNavigation } from "@/lib/adminNavigation";

type SaaSShellProps = {
  user: PublicSaaSUser;
  title: React.ReactNode;
  eyebrow?: React.ReactNode;
  actionHref?: string;
  actionLabel?: React.ReactNode;
  children: React.ReactNode;
};

const appLinks = [
  { href: "/app", label: <T k="dashboard.title" /> },
  { href: "/app/websites", label: <T k="websites.title" /> },
  { href: "/app/settings", label: <T k="common.settings" /> },
];

export default async function SaaSShell({
  user,
  title,
  eyebrow,
  actionHref = "/app/websites",
  actionLabel = <T k="websites.title" />,
  children,
}: SaaSShellProps) {
  const pathname = (await headers()).get("x-current-path") ?? "/";
  if (classifyRouteSurface(pathname) === "customer-management") {
    return (
      <section className="saas-shell saas-customer-shell" data-route-surface="customer-management">
        <div className="saas-shell-main">
          <header className="saas-shell-header">
            <div>
              {eyebrow && <span>{eyebrow}</span>}
              <h1>{title}</h1>
            </div>
            <div className="saas-shell-header-actions">
              {pathname !== "/app" && (
                <Link className="saas-shell-header-link" href="/app">
                  <ArrowLeft size={14} />
                  Back to My Websites
                </Link>
              )}
              {eyebrow && actionHref !== "/app/websites" && (
                <Link className="saas-shell-header-link" href={actionHref}>
                  {actionLabel}
                </Link>
              )}
            </div>
          </header>
          {children}
        </div>
      </section>
    );
  }

  if (classifyRouteSurface(pathname) === "admin") {
    const adminNavigation = getAdminNavigation(pathname, user);

    return (
      <section className="saas-shell saas-admin-shell" data-route-surface="admin">
        <div className="saas-shell-main">
          <header className="saas-shell-header saas-admin-context-header">
            <div>
              <span>Administration</span>
              <h1>{title}</h1>
            </div>
          </header>
          <nav className="saas-admin-context-nav" aria-label="Administration">
            {adminNavigation.map((item) => (
              <Link key={item.href} href={item.href} aria-current={item.active ? "page" : undefined}>
                {item.label}
              </Link>
            ))}
          </nav>
          {children}
        </div>
      </section>
    );
  }

  const canUseAdmin = isSaaSAdmin(user);
  const canManagePackages = isSaaSSuperAdmin(user);

  return (
    <SaaSI18nProvider userLocale={user.language} persistForUser>
    <main className="saas-shell">
      <aside className="saas-shell-sidebar">
        <Link className="saas-shell-brand" href="/app">
          <span>WebPages</span>
          <strong><T k="dashboard.title" /></strong>
        </Link>

        <nav className="saas-shell-nav" aria-label="SaaS navigation">
          {appLinks.map((item) => (
            <Link key={item.href} href={item.href}>
              {item.label}
            </Link>
          ))}
          {canUseAdmin && (
            <>
              <span className="saas-shell-nav-label"><T k="navigation.admin" /></span>
              <Link href="/admin"><T k="navigation.adminHome" /></Link>
              {canManagePackages && <Link href="/admin/packages"><T k="navigation.packages" /></Link>}
              {canManagePackages && <Link href="/admin/translations"><T k="navigation.translations" /></Link>}
              <Link href="/admin/websites"><T k="navigation.allWebsites" /></Link>
              <Link href="/admin/users"><T k="navigation.users" /></Link>
            </>
          )}
        </nav>

      </aside>

      <section className="saas-shell-main">
        <header className="saas-shell-header">
          <div>
            <span>{eyebrow ?? <T k="dashboard.workspace" />}</span>
            <h1>{title}</h1>
          </div>
          <div className="saas-shell-header-actions">
            <LanguageSwitcher />
            <ThemeToggle variant="ghost" size="md" />
            <Link className="saas-shell-header-link" href={actionHref}>
              {actionLabel}
            </Link>
            <div className="saas-shell-account">
              <div className="saas-shell-account-copy">
                <span>{user.name}</span>
                <small>{user.email}</small>
              </div>
              <LogoutButton />
            </div>
          </div>
        </header>
        {children}
      </section>
    </main>
    </SaaSI18nProvider>
  );
}
