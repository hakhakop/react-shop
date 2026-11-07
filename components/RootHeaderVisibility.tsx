"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PlatformHeaderSurfaceContext } from "./PlatformHeaderSurfaceContext";
import { classifyRouteSurface, usesPlatformHeader } from "@/lib/routeSurface";

type RootHeaderVisibilityProps = {
  initialPathname: string;
  tenantSlugs?: string[];
  children: ReactNode;
};

export default function RootHeaderVisibility({
  initialPathname,
  tenantSlugs,
  children,
}: RootHeaderVisibilityProps) {
  const pathname = usePathname();
  const currentPathname = pathname ?? initialPathname;

  const surface = classifyRouteSurface(currentPathname, { tenantSlugs });
  if (!usesPlatformHeader(surface)) return null;

  return (
    <PlatformHeaderSurfaceContext.Provider value={surface}>
      {children}
    </PlatformHeaderSurfaceContext.Provider>
  );
}
