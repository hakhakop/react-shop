"use client";

import { createContext } from "react";
import type { RouteSurface } from "@/lib/routeSurface";

// Only the root platform header receives this context. Tenant and Builder
// headers keep their configured presentation through the default value.
export const PlatformHeaderSurfaceContext = createContext<RouteSurface>("platform-public");
