import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import ts from "typescript";
import { isSaaSAdmin, isSaaSSuperAdmin, type PublicSaaSUser } from "@/lib/authRoles";

// Execute the real server boundaries with isolated dependencies. Unexpected
// data access throws, so denial tests cannot pass after reading/writing data.
function loadServerModule(file: string, dependencies: Record<string, unknown>) {
  const loaded = { exports: {} as Record<string, (...args: any[]) => any> };
  const unavailable = new Proxy({}, {
    get: (_target, name) => {
      if (name === "__esModule") return true;
      return () => { throw new Error(`Unexpected data access: ${String(name)}`); };
    },
  });
  const resolve = (name: string) => {
    if (name in dependencies) return dependencies[name];
    if (name === "next/server") return { NextRequest, NextResponse };
    if (name === "react" || name === "react/jsx-runtime" || name.startsWith("node:")) return require(name);
    return unavailable;
  };
  new Function("require", "module", "exports", ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText)(resolve, loaded, loaded.exports);
  return loaded.exports;
}

function user(role: PublicSaaSUser["role"]): PublicSaaSUser {
  return { id: "owner", role, name: "Test", email: "test@example.invalid", createdAt: "", updatedAt: "" };
}

function scopeHarness(currentUser: PublicSaaSUser | null, website?: { id: string; ownerId: string; status: string }) {
  const reads: string[] = [];
  const initialized: string[] = [];
  const auth = { getCurrentUser: async () => currentUser, isSaaSAdmin, isSaaSSuperAdmin };
  const scope = loadServerModule("lib/websiteBuilderAccess.ts", {
    "@/lib/auth": auth,
    "@/lib/websites": {
      getWebsiteByIdOrSlug: async (id: string) => { reads.push(id); return website; },
      canAccessWebsiteBuilder: (u: PublicSaaSUser, w: typeof website) => !!w && (u.id === w.ownerId || isSaaSAdmin(u)),
      isWebsitePreparing: (w: typeof website) => w?.status === "preparing",
    },
    "@/lib/websiteBuilderData": { ensureWebsiteBuilderData: async (id: string) => { initialized.push(id); } },
  });
  return { scope, auth, reads, initialized };
}

const routes = [
  ["builder-layouts", ["GET", "POST", "DELETE"]],
  ["builder-pages", ["GET", "POST", "PUT", "DELETE"]],
  ["builder-shell", ["GET", "POST"]],
  ["builder-theme-settings", ["GET", "POST"]],
  ["builder-templates", ["GET", "POST", "DELETE"]],
  ["builder-layouts/preview", ["POST"]],
  ["builder-editor-context", ["GET"]],
  ["builder-template-context", ["GET", "POST"]],
  ["builder-individual-context", ["GET", "POST"]],
  ["routing-templates", ["GET", "POST", "DELETE"]],
  ["individual-layouts", ["GET", "POST", "DELETE"]],
  ["content-discovery", ["GET"]],
  ["wordpress-content-schema", ["GET"]],
  ["wordpress-navigation", ["GET", "POST"]],
  ["wordpress-media", ["GET", "POST", "PATCH", "DELETE"]],
  ["builder-uploads", ["POST"]],
] as const;

for (const role of [null, "user", "admin", "super_admin"] as const) {
  test(`root scope role policy: ${role ?? "anonymous"}`, async () => {
    const h = scopeHarness(role ? user(role) : null);
    for (const query of ["", "?websiteId="]) {
      const result = await h.scope.getAuthorizedWebsiteBuilderScope(new NextRequest(`http://localhost/api/builder-layouts${query}`));
      if (role === "super_admin") expect(result.scope).toEqual({});
      else expect(result.error.status).toBe(role ? 403 : 401);
    }
    expect(h.reads).toEqual([]);
    expect(h.initialized).toEqual([]);
  });
}

for (const role of [null, "user", "admin"] as const) {
  test(`all root editor API methods reject ${role ?? "anonymous"} before data/body access`, async () => {
    const h = scopeHarness(role ? user(role) : null);
    for (const [route, methods] of routes) {
      const handlers = loadServerModule(`app/api/${route}/route.ts`, {
        "@/lib/websiteBuilderAccess": h.scope,
        "@/lib/auth": h.auth,
      });
      for (const method of methods) {
        const response = await handlers[method](new NextRequest(`http://localhost/api/${route}`, { method }));
        expect(response.status, `${method} ${route}`).toBe(role ? 403 : 401);
      }
    }
    expect(h.reads).toEqual([]);
    expect(h.initialized).toEqual([]);
  });
}

test("tenant ownership, operator access and preparation checks remain enforced", async () => {
  const cases = [
    { role: null, ownerId: "owner", status: "ready", expected: 401 },
    { role: "user", ownerId: "other", status: "ready", expected: 403 },
    { role: "user", ownerId: "owner", status: "preparing", expected: 409 },
    { role: "user", ownerId: "owner", status: "ready", expected: 200 },
    { role: "admin", ownerId: "other", status: "preparing", expected: 200 },
    { role: "super_admin", ownerId: "other", status: "preparing", expected: 200 },
  ] as const;
  for (const c of cases) {
    const h = scopeHarness(c.role ? user(c.role) : null, { id: "tenant-id", ownerId: c.ownerId, status: c.status });
    const result = await h.scope.getAuthorizedWebsiteBuilderScope(new NextRequest("http://localhost/api/builder-layouts?websiteId=tenant-slug"));
    if (c.expected === 200) {
      expect(result.scope).toEqual({ websiteId: "tenant-id" });
      expect(h.initialized).toEqual(["tenant-id"]);
    } else {
      expect(result.error.status).toBe(c.expected);
      expect(h.initialized).toEqual([]);
    }
  }
});

for (const file of ["app/dashboard/page.tsx", "app/dashboard/preview/page.tsx"]) {
  test(`${file} gates hydration and preserves anonymous login redirect`, async () => {
    for (const role of [null, "user", "admin", "super_admin"] as const) {
      const h = scopeHarness(role ? user(role) : null);
      const denied = () => null;
      const page = loadServerModule(file, {
        "@/lib/auth": h.auth,
        "@/components/saas/AccessDenied": { __esModule: true, default: denied },
        "next/headers": { cookies: async () => ({ get: () => undefined }) },
        "next/navigation": { redirect: (path: string) => { throw new Error(`redirect:${path}`); } },
        "@/lib/saasRoutes": { loginRedirectFor: (path: string) => `/login?next=${encodeURIComponent(path)}` },
        "@/lib/builderLayouts": { normalizeBuilderLayoutKey: () => { throw new Error("Authorized hydration reached"); } },
      });
      const run = () => page.default({ searchParams: Promise.resolve({ page: "home" }) });
      if (!role) await expect(run()).rejects.toThrow("redirect:/login?next=");
      else if (role === "super_admin") await expect(run()).rejects.toThrow("Authorized hydration reached");
      else expect((await run()).type).toBe(denied);
    }
  });
}

test("root super admin and tenant owner reach upload validation without writing files", async () => {
  for (const query of ["", "?websiteId=tenant"]) {
    const h = scopeHarness(user(query ? "user" : "super_admin"), { id: "tenant", ownerId: "owner", status: "ready" });
    const route = loadServerModule("app/api/builder-uploads/route.ts", { "@/lib/websiteBuilderAccess": h.scope });
    const response = await route.POST(new NextRequest(`http://localhost/api/builder-uploads${query}`, { method: "POST", body: new FormData() }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "No image file was uploaded." });
  }
});

test("authorized root and tenant theme writes retain their exact storage scope", async () => {
  for (const query of ["", "?websiteId=tenant-slug"]) {
    const h = scopeHarness(user(query ? "user" : "super_admin"), { id: "tenant-id", ownerId: "owner", status: "ready" });
    const writes: unknown[] = [];
    const settings = { provider: "yootheme" };
    const route = loadServerModule("app/api/builder-theme-settings/route.ts", {
      "@/lib/websiteBuilderAccess": h.scope,
      "@/lib/builderThemeSettings": { normalizeBuilderThemeSettings: (value: unknown) => value },
      "@/lib/builderThemeSettings.server": {
        writeBuilderThemeSettings: async (value: unknown, scope: unknown) => { writes.push({ value, scope }); },
        getBuilderThemeSettings: async () => settings,
      },
    });
    const response = await route.POST(new NextRequest(`http://localhost/api/builder-theme-settings${query}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings),
    }));
    expect(response.status).toBe(200);
    expect(writes).toEqual([{ value: settings, scope: query ? { websiteId: "tenant-id" } : {} }]);
  }
});

test("public root pages remain accessible and real anonymous editor requests are blocked", async ({ request }) => {
  const home = await request.get("/");
  expect(home.status()).toBe(200);
  const templates = await request.get("/templates");
  expect(templates.status()).toBe(200);
  const editor = await request.get("/dashboard?page=home", { maxRedirects: 0 });
  expect(editor.status()).toBe(307);
  expect(editor.headers().location).toContain("/login?next=");
  for (const path of ["builder-layouts", "builder-shell", "builder-templates"]) {
    expect((await request.get(`/api/${path}`)).status()).toBe(401);
  }
  expect((await request.post("/api/builder-uploads", { data: "invalid" })).status()).toBe(401);
});
