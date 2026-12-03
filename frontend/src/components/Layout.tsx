import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  LayoutDashboard, Boxes, ArrowLeftRight, Layers, AlertTriangle, Truck, ShoppingCart, Hash, Tag, Database,
  Users, ScrollText, Settings as SettingsIcon, LogOut, Moon, Sun, Search, Menu, X, UserCircle, ScanLine,
} from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useItems, useSettings } from "../lib/hooks";
import { cx, num, setCurrency } from "../lib/format";
import type { Role } from "../lib/types";

interface NavItem { to: string; label: string; icon: ReactNode; role?: Role }

// Grouped like the original app's sheets, plus the new admin pages.
const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Stock", items: [
    { to: "/", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" /> },
    { to: "/items", label: "Inventory", icon: <Boxes className="h-4 w-4" /> },
    { to: "/transactions", label: "Transactions", icon: <ArrowLeftRight className="h-4 w-4" /> },
    { to: "/scan", label: "Scan", icon: <ScanLine className="h-4 w-4" /> },
  ] },
  { group: "Build", items: [
    { to: "/boms", label: "BOMs & builds", icon: <Layers className="h-4 w-4" /> },
    { to: "/shortages", label: "Shortage list", icon: <AlertTriangle className="h-4 w-4" /> },
  ] },
  { group: "Purchase", items: [
    { to: "/purchase-orders", label: "Purchase orders", icon: <ShoppingCart className="h-4 w-4" /> },
    { to: "/vendors", label: "Vendors", icon: <Truck className="h-4 w-4" /> },
  ] },
  { group: "Setup", items: [
    { to: "/coding", label: "Item coding", icon: <Hash className="h-4 w-4" /> },
    { to: "/labels", label: "Labels", icon: <Tag className="h-4 w-4" /> },
    { to: "/data", label: "Import / export", icon: <Database className="h-4 w-4" /> },
    { to: "/users", label: "Users", icon: <Users className="h-4 w-4" />, role: "admin" },
    { to: "/audit", label: "Audit log", icon: <ScrollText className="h-4 w-4" />, role: "admin" },
    { to: "/settings", label: "Settings", icon: <SettingsIcon className="h-4 w-4" />, role: "admin" },
  ] },
];

// Phones get a bottom tab bar with the four most-used pages.
const MOBILE_TABS: NavItem[] = [
  { to: "/", label: "Home", icon: <LayoutDashboard className="h-5 w-5" /> },
  { to: "/items", label: "Items", icon: <Boxes className="h-5 w-5" /> },
  { to: "/scan", label: "Scan", icon: <ScanLine className="h-5 w-5" /> },
  { to: "/boms", label: "Build", icon: <Layers className="h-5 w-5" /> },
];

function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("labinv-theme", dark ? "dark" : "light");
    } catch {
      /* private mode: theme just won't be remembered */
    }
  }, [dark]);
  return [dark, setDark] as const;
}

export function Layout() {
  const { user, status, can, refresh } = useAuth();
  const { data: settings } = useSettings();
  const [dark, setDark] = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (settings) setCurrency(settings.currency_symbol);
  }, [settings]);

  // Ctrl+K / Cmd+K / "/" opens quick search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable]");
      if ((e.key === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } finally {
      await refresh();
      navigate("/");
    }
  };

  const sidebar = (
    <nav className="flex h-full flex-col gap-4 overflow-y-auto px-3 py-4">
      {NAV.map((g) => {
        const items = g.items.filter((i) => !i.role || can(i.role));
        if (!items.length) return null;
        return (
          <div key={g.group}>
            <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g.group}</div>
            {items.map((i) => (
              <NavLink
                key={i.to}
                to={i.to}
                end={i.to === "/"}
                onClick={() => setMenuOpen(false)}
                className={({ isActive }) =>
                  cx("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium", isActive ? "bg-brand-50 text-brand-700 dark:bg-slate-800 dark:text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800/60")
                }
              >
                {i.icon}
                {i.label}
              </NavLink>
            ))}
          </div>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen md:flex">
      {/* desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:block print:hidden">
        <div className="flex h-14 items-center gap-2 border-b border-slate-200 px-4 dark:border-slate-800">
          <img src="/favicon.svg" alt="" className="h-7 w-7" />
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{status?.lab_name || "Lab Inventory"}</div>
            <div className="text-[11px] text-slate-500">Inventory & builds</div>
          </div>
        </div>
        {sidebar}
      </aside>

      {/* mobile slide-over menu */}
      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden print:hidden" onClick={() => setMenuOpen(false)}>
          <div className="absolute inset-0 bg-slate-900/50" />
          <aside className="absolute inset-y-0 left-0 w-72 bg-white dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
              <span className="font-bold">{status?.lab_name || "Lab Inventory"}</span>
              <button onClick={() => setMenuOpen(false)} aria-label="Close menu"><X className="h-5 w-5" /></button>
            </div>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-200 bg-white/90 px-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 md:px-6 print:hidden">
          <button className="rounded-md p-2 md:hidden" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <button onClick={() => setPaletteOpen(true)} className="flex h-9 flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-500 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 md:max-w-md">
            <Search className="h-4 w-4" />
            <span className="flex-1 text-left">Search items, pages…</span>
            <kbd className="hidden rounded border border-slate-300 px-1.5 text-[10px] dark:border-slate-600 sm:inline">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={() => setDark(!dark)} className="rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Toggle dark mode" title="Dark mode">
              {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>
            <NavLink to="/profile" className="flex items-center gap-2 rounded-md p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" title="My profile">
              <UserCircle className="h-6 w-6 text-slate-500" />
              <span className="hidden text-left leading-tight sm:block">
                <span className="block text-sm font-medium">{user?.display_name}</span>
                <span className="block text-[11px] capitalize text-slate-500">{user?.role}</span>
              </span>
            </NavLink>
            <button onClick={logout} className="rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Log out" title="Log out">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-3 pb-24 pt-5 md:px-6 md:pb-10 print:p-0">
          <Outlet />
        </main>

        {/* phone bottom bar */}
        <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-slate-800 dark:bg-slate-900 md:hidden print:hidden">
          {MOBILE_TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === "/"} className={({ isActive }) => cx("flex flex-col items-center gap-0.5 py-2 text-[11px]", isActive ? "text-brand-600" : "text-slate-500")}>
              {t.icon}
              {t.label}
            </NavLink>
          ))}
          <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] text-slate-500">
            <Menu className="h-5 w-5" />
            More
          </button>
        </nav>
      </div>

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

/** Ctrl+K: jump to any page or item by typing a few letters. */
function CommandPalette({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const { data: items = [] } = useItems();
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const navigate = useNavigate();

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    const pages = NAV.flatMap((g) => g.items)
      .filter((i) => !i.role || can(i.role))
      .filter((p) => !t || p.label.toLowerCase().includes(t))
      .map((p) => ({ key: `p${p.to}`, label: p.label, sub: "Page", to: p.to }));
    const its = t
      ? items
          .filter((i) => [i.item_code, i.item_name, i.mfr_part_no, i.lab_location].some((f) => f?.toLowerCase().includes(t)))
          .slice(0, 12)
          .map((i) => ({ key: `i${i.id}`, label: `${i.item_code} — ${i.item_name}`, sub: `${num(i.current_stock)} ${i.unit} · ${i.stock_status}`, to: `/items/${encodeURIComponent(i.item_code)}` }))
      : [];
    return [...its, ...pages].slice(0, 16);
  }, [q, items, can]);

  const go = (to: string) => {
    navigate(to);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-slate-900">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 dark:border-slate-800">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            autoFocus
            value={q}
            onChange={(e) => (setQ(e.target.value), setHi(0))}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, results.length - 1)));
              if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
              if (e.key === "Enter" && results[hi]) go(results[hi].to);
            }}
            placeholder="Item code, name, part no., location or page…"
            className="h-12 flex-1 bg-transparent text-sm focus:outline-none"
          />
        </div>
        <ul className="max-h-[50vh] overflow-y-auto py-1">
          {results.map((r, i) => (
            <li key={r.key}>
              <button onMouseEnter={() => setHi(i)} onClick={() => go(r.to)} className={cx("flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-sm", i === hi && "bg-brand-50 dark:bg-slate-800")}>
                <span className="truncate">{r.label}</span>
                <span className="shrink-0 text-xs text-slate-500">{r.sub}</span>
              </button>
            </li>
          ))}
          {!results.length && <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
