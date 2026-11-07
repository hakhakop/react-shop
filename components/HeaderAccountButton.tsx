"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { ChevronDown, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { SiteIcon } from "@/components/ui/SiteIcon";

type AuthUser = {
  id?: string;
  name?: string;
  email?: string;
  role?: "user" | "admin" | "super_admin";
} | null;

type HeaderAccountButtonProps = {
  context?: "platform" | "storefront";
};

const accountLinks = [
  { href: "/app", label: "My Websites" },
  { href: "/templates", label: "Create Website" },
  { href: "/app/settings", label: "Account Settings" },
] as const;

export default function HeaderAccountButton({
  context = "storefront",
}: HeaderAccountButtonProps) {
  const router = useRouter();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [authState, setAuthState] = useState<{
    status: "checking" | "logged-in" | "logged-out";
    user: AuthUser;
  }>({ status: "checking", user: null });
  const [isOpen, setIsOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    if (context !== "platform") return;
    let cancelled = false;

    async function checkAuth() {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok) {
          if (!cancelled) setAuthState({ status: "logged-out", user: null });
          return;
        }
        const data = (await res.json()) as { user?: AuthUser };
        if (!cancelled) {
          setAuthState(data.user
            ? { status: "logged-in", user: data.user }
            : { status: "logged-out", user: null });
        }
      } catch {
        if (!cancelled) setAuthState({ status: "logged-out", user: null });
      }
    }

    void checkAuth();
    return () => { cancelled = true; };
  }, [context]);

  useEffect(() => {
    if (!isOpen) return;
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();

    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [isOpen]);

  if (context !== "platform") {
    return (
      <Link
        href="/my-account"
        className="header-account-pill header-account-pill--storefront"
        aria-label="My account"
      >
        <span className="header-account-icon">
          <SiteIcon name="user" className="h-4 w-4" />
        </span>
        <span className="header-account-copy"><strong>Account</strong></span>
      </Link>
    );
  }

  if (authState.status !== "logged-in") {
    const checking = authState.status === "checking";
    return (
      <Link
        href="/login"
        className={`header-account-pill header-account-pill--${checking ? "checking" : "logged-out"}`}
        aria-label={checking ? "Account, checking sign-in status" : "Log in to account"}
      >
        <span className="header-account-icon"><SiteIcon name="user" className="h-4 w-4" /></span>
        <span className="header-account-copy">
          <strong>Account</strong>
          <small>{checking ? "Checking account" : "Sign in"}</small>
        </span>
        <span className="header-account-state" aria-hidden="true" />
      </Link>
    );
  }

  const isAdmin = authState.user?.role === "admin" || authState.user?.role === "super_admin";
  const visibleAccountLinks = isAdmin
    ? [...accountLinks, { href: "/admin", label: "Admin Panel" }]
    : accountLinks;

  const focusMenuItem = (index: number) => menuRef.current
    ?.querySelectorAll<HTMLElement>("[role='menuitem']")
    .item(index)?.focus();

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']");
    if (!items?.length) return;
    const currentIndex = Array.from(items).indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      setIsOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      focusMenuItem((currentIndex + 1 + items.length) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusMenuItem((currentIndex - 1 + items.length) % items.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusMenuItem(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusMenuItem(items.length - 1);
    } else if (event.key === "Tab") {
      event.preventDefault();
      setIsOpen(false);
      const outsideMenu = Array.from(document.querySelectorAll<HTMLElement>(
        "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
      )).filter((element) =>
        !menuRef.current?.contains(element) && element.getClientRects().length > 0,
      );
      const triggerIndex = outsideMenu.indexOf(triggerRef.current!);
      const nextIndex = triggerIndex + (event.shiftKey ? -1 : 1);
      (outsideMenu[nextIndex] ?? triggerRef.current)?.focus();
    }
  }

  async function handleLogout() {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    setIsOpen(false);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="header-account-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="header-account-pill header-account-pill--logged-in"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-label={`Account, signed in as ${authState.user?.name ?? "user"}`}
        onClick={() => setIsOpen((open) => !open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setIsOpen(true);
          }
        }}
      >
        <span className="header-account-icon"><SiteIcon name="user" className="h-4 w-4" /></span>
        <span className="header-account-copy">
          <strong>{authState.user?.name || "Account"}</strong>
          <small>WebPages account</small>
        </span>
        <ChevronDown className="header-account-chevron" size={14} aria-hidden="true" />
      </button>
      {isOpen && (
        <div
          ref={menuRef}
          id={menuId}
          className="header-account-dropdown"
          role="menu"
          aria-label="WebPages account"
          onKeyDown={handleMenuKeyDown}
        >
          {visibleAccountLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              role="menuitem"
              tabIndex={-1}
              onClick={() => setIsOpen(false)}
            >
              {item.label}
            </Link>
          ))}
          <div className="header-account-dropdown-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={isLoggingOut}
            onClick={() => void handleLogout()}
          >
            <LogOut size={15} aria-hidden="true" />
            {isLoggingOut ? "Logging out…" : "Log Out"}
          </button>
        </div>
      )}
    </div>
  );
}
