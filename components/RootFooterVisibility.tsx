"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { classifyRouteSurface, usesPlatformFooter } from "@/lib/routeSurface";

type RootFooterVisibilityProps = {
  initialPathname: string;
  tenantSlugs?: string[];
  children: ReactNode;
};

export default function RootFooterVisibility({
  initialPathname,
  tenantSlugs,
  children,
}: RootFooterVisibilityProps) {
  const pathname = usePathname();
  const currentPathname = pathname ?? initialPathname;

  if (!usesPlatformFooter(classifyRouteSurface(currentPathname, { tenantSlugs }))) return null;

  return children;
}
