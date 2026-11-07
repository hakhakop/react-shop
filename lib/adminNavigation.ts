import { isSaaSSuperAdmin, type PublicSaaSUser } from "@/lib/authRoles";

export function getAdminNavigation(pathname: string, user: PublicSaaSUser) {
  return [
    { href: "/admin", label: "Overview", active: pathname === "/admin" },
    { href: "/admin/websites", label: "All Websites", active: pathname.startsWith("/admin/websites") },
    { href: "/admin/global-starters", label: "Global Starters", active: pathname.startsWith("/admin/global-starters") },
    { href: "/admin/users", label: "Users", active: pathname.startsWith("/admin/users") },
    ...(isSaaSSuperAdmin(user) ? [
      { href: "/admin/packages", label: "Packages", active: pathname.startsWith("/admin/packages") },
      { href: "/admin/translations", label: "Translations", active: pathname.startsWith("/admin/translations") },
    ] : []),
  ];
}
