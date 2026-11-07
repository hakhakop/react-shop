import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import ts from "typescript";

function loadRoute(file: string, currentUser: unknown) {
  const loaded = { exports: {} as Record<string, (...args: any[]) => any> };
  const portfolio = function MyWebsitesContent() {};
  const dependencies: Record<string, unknown> = {
    "next/headers": { cookies: async () => ({ get: () => undefined }) },
    "next/navigation": { redirect: (path: string) => { throw new Error(`redirect:${path}`); } },
    "@/lib/auth": { getCurrentUser: async () => currentUser },
    "@/lib/saasRoutes": { loginRedirectFor: (path: string) => `/login?next=${encodeURIComponent(path)}` },
    "@/components/saas/MyWebsitesContent": { __esModule: true, default: portfolio },
    "react/jsx-runtime": require("react/jsx-runtime"),
  };
  const resolve = (name: string) => {
    if (name in dependencies) return dependencies[name];
    throw new Error(`Unexpected import: ${name}`);
  };
  new Function("require", "module", "exports", ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText)(resolve, loaded, loaded.exports);
  return { page: loaded.exports.default, portfolio };
}

const signedInUser = {
  id: "owner",
  name: "Test Owner",
  email: "owner@example.invalid",
  role: "user",
  createdAt: "",
  updatedAt: "",
};

test("/app keeps its authentication redirect and sends registration feedback to My Websites", async () => {
  const signedOut = loadRoute("app/app/page.tsx", null);
  await expect(signedOut.page({ searchParams: Promise.resolve({ registered: "1" }) }))
    .rejects.toThrow("redirect:/login?next=%2Fapp");

  const signedIn = loadRoute("app/app/page.tsx", signedInUser);
  const element = await signedIn.page({ searchParams: Promise.resolve({ registered: "1" }) });
  expect(element.type).toBe(signedIn.portfolio);
  expect(element.props).toMatchObject({ user: signedInUser, registered: true, showAccountSummary: true });
});

test("/app/websites remains an authenticated compatibility route using the shared portfolio", async () => {
  const signedOut = loadRoute("app/app/websites/page.tsx", null);
  await expect(signedOut.page()).rejects.toThrow("redirect:/login?next=%2Fapp%2Fwebsites");

  const signedIn = loadRoute("app/app/websites/page.tsx", signedInUser);
  const element = await signedIn.page();
  expect(element.type).toBe(signedIn.portfolio);
  expect(element.props).toEqual({ user: signedInUser });
});
