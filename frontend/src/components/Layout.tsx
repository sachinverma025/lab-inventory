import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutDashboard, Boxes, ArrowLeftRight, Layers, AlertTriangle, Truck, ShoppingCart, Hash, Tag, Database,
  Users, ScrollText, Settings as SettingsIcon, LogOut, Moon, Sun, Search, Menu, X, ScanLine, HardDriveDownload,
  Download, Plus, Minus,
} from "lucide-react";
import { api, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useItems, useSettings } from "../lib/hooks";
import { useGlobalSearch } from "../lib/search";
import { cx, num, setCurrency } from "../lib/format";
import type { BackupInfo, Dashboard, Role } from "../lib/types";
import { Button } from "./ui";
import { TxForm } from "../pages/Transactions";
import { ItemForm } from "../pages/Inventory";

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  role?: Role;
  badge?: "inv" | "short" | "po";
}

const PRIMARY_NAV: NavItem[] = [
  { to: "/", label: "Dashboard", icon: <LayoutDashboard className="h-[15px] w-[15px]" /> },
  { to: "/items", label: "Inventory Master", icon: <Boxes className="h-[15px] w-[15px]" />, badge: "inv" },
  { to: "/boms", label: "CRPA BOM & Build", icon: <Layers className="h-[15px] w-[15px]" /> },
  { to: "/shortages", label: "Shortage & Buy", icon: <AlertTriangle className="h-[15px] w-[15px]" />, badge: "short" },
  { to: "/transactions", label: "Transactions (IN/OUT)", icon: <ArrowLeftRight className="h-[15px] w-[15px]" /> },
  { to: "/purchase-orders", label: "Purchase Orders", icon: <ShoppingCart className="h-[15px] w-[15px]" />, badge: "po" },
  { to: "/vendors", label: "Vendors", icon: <Truck className="h-[15px] w-[15px]" /> },
  { to: "/coding", label: "Item Coding System", icon: <Hash className="h-[15px] w-[15px]" /> },
  { to: "/labels", label: "Bin Labels", icon: <Tag className="h-[15px] w-[15px]" /> },
  { to: "/scan", label: "Scan QR / Code", icon: <ScanLine className="h-[15px] w-[15px]" /> },
  { to: "/data", label: "Import / Export & DB", icon: <Database className="h-[15px] w-[15px]" /> },
];

const ADMIN_NAV: NavItem[] = [
  { to: "/users", label: "Users & Roles", icon: <Users className="h-[15px] w-[15px]" />, role: "admin" },
  { to: "/audit", label: "Audit Log", icon: <ScrollText className="h-[15px] w-[15px]" />, role: "admin" },
  { to: "/settings", label: "Lab Settings", icon: <SettingsIcon className="h-[15px] w-[15px]" />, role: "admin" },
];

const MOBILE_TABS: NavItem[] = [
  { to: "/", label: "Home", icon: <LayoutDashboard className="h-5 w-5" /> },
  { to: "/items", label: "Items", icon: <Boxes className="h-5 w-5" /> },
  { to: "/scan", label: "Scan", icon: <ScanLine className="h-5 w-5" /> },
  { to: "/boms", label: "Build", icon: <Layers className="h-5 w-5" /> },
];

function pageTitleFor(pathname: string): string {
  if (pathname === "/") return "Dashboard";
  if (pathname.startsWith("/items/")) return "Item Details";
  if (pathname === "/items") return "Inventory Master";
  if (pathname.startsWith("/boms")) return "CRPA BOM & 1-Click Build";
  if (pathname === "/shortages") return "Shortage & Purchase List";
  if (pathname === "/transactions") return "Transactions Ledger (IN / OUT)";
  if (pathname.startsWith("/purchase-orders")) return "Purchase Orders";
  if (pathname === "/vendors") return "Vendors";
  if (pathname === "/coding") return "Item Coding System";
  if (pathname === "/labels") return "Bin Labels";
  if (pathname === "/scan") return "QR / Barcode Scanner";
  if (pathname === "/data") return "Import / Export & Database";
  if (pathname === "/users") return "Users & Roles";
  if (pathname === "/audit") return "Audit Log";
  if (pathname === "/settings") return "Lab Settings";
  if (pathname === "/profile") return "My Profile";
  return "Lab Inventory";
}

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
  const { data: items = [] } = useItems();
  const { data: dash } = useQuery({ queryKey: ["dashboard"], queryFn: () => api.get<Dashboard>("/dashboard"), staleTime: 30_000 });
  const { query, setQuery } = useGlobalSearch();
  const [dark, setDark] = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickTx, setQuickTx] = useState<"IN" | "OUT" | null>(null);
  const [quickItem, setQuickItem] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();

  const quickBackup = useAction(() => api.post<BackupInfo>("/backups"), {
    ok: (b) => `Backup created: ${b.name}`,
  });

  useEffect(() => {
    if (settings) setCurrency(settings.currency_symbol);
  }, [settings]);

  // Mobile drawer: close with Esc, and close when the page changes.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  useEffect(() => setMenuOpen(false), [location.pathname]);

  // Ctrl+K focuses the topbar global search input (or opens quick palette on mobile).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (searchInputRef.current && window.innerWidth >= 640) {
          searchInputRef.current.focus();
          searchInputRef.current.select();
        } else {
          setPaletteOpen(true);
        }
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

  const renderNavItem = (i: NavItem) => {
    const pill =
      i.badge === "inv"
        ? items.length
        : i.badge === "short"
          ? dash?.items_to_buy ?? 0
          : i.badge === "po"
            ? dash?.open_pos ?? 0
            : 0;
    const showPill = i.badge === "inv" || pill > 0;
    const warnPill = i.badge === "short" && pill > 0;

    return (
      <NavLink
        key={i.to}
        to={i.to}
        end={i.to === "/"}
        onClick={() => setMenuOpen(false)}
        className={({ isActive }) =>
          cx(
            "flex w-full items-center gap-[10px] rounded-[8px] px-[12px] py-[9px] text-[13px] transition-colors",
            isActive
              ? "bg-[var(--sidebar-active)] font-semibold text-white"
              : "font-medium text-[var(--sidebar-text)] hover:bg-white/[0.07] hover:text-white",
          )
        }
      >
        <span className="flex w-[18px] shrink-0 items-center justify-center">{i.icon}</span>
        <span className="truncate">{i.label}</span>
        {showPill && (
          <span
            className={cx(
              "ml-auto rounded-full px-[7px] py-[1px] text-[11px] font-semibold text-white tabular-nums",
              warnPill ? "bg-[#dc2626]" : "bg-white/[0.14]",
            )}
          >
            {pill}
          </span>
        )}
      </NavLink>
    );
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[var(--sidebar-bg)] text-[var(--sidebar-text)]">
      {/* Brand header */}
      <div className="flex items-center gap-[11px] border-b border-white/[0.08] px-4 py-[18px]">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-[#3b82f6] to-[#1d4ed8] text-[12px] font-extrabold tracking-[0.6px] text-white">
          CRPA
        </div>
        <div className="min-w-0">
          <div className="truncate text-[14.5px] font-bold leading-[1.2] text-white">
            {settings?.lab_name || status?.lab_name || "Electronics Lab"}
          </div>
          <div className="text-[11.5px] text-[#94a3b8]">Inventory &amp; BOM Suite</div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex flex-1 flex-col gap-[3px] overflow-y-auto px-[10px] py-3">
        {PRIMARY_NAV.filter((i) => !i.role || can(i.role)).map(renderNavItem)}
        {can("admin") && (
          <>
            <div className="mt-2 px-3 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-[#64748b]">
              Administration
            </div>
            {ADMIN_NAV.map(renderNavItem)}
          </>
        )}
      </nav>

      {/* Sidebar Footer */}
      <div className="flex flex-col gap-2.5 border-t border-white/[0.08] px-[14px] py-3">
        <div>
          <div className="mb-1 text-[11px] text-[#94a3b8]">Signed In (Active User)</div>
          <div className="flex items-center gap-1.5">
            <NavLink
              to="/profile"
              onClick={() => setMenuOpen(false)}
              className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-[6px] border border-[#334155] bg-[#1e293b] px-2 py-1.5 text-[12.5px] font-semibold text-white hover:border-[#475569]"
              title="Account & active sessions"
            >
              <span className="truncate">{user?.display_name}</span>
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-[#cbd5e1]">
                {user?.role}
              </span>
            </NavLink>
            <button
              onClick={logout}
              title="Log out"
              aria-label="Log out"
              className="rounded-[6px] border border-[#334155] bg-[#1e293b] p-1.5 text-[#cbd5e1] hover:border-[#ef4444] hover:text-white"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setDark(!dark)}
            title="Toggle Dark/Light Theme"
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[#334155] bg-transparent px-2 py-1 text-[11.5px] font-semibold text-[#cbd5e1] hover:bg-white/[0.06] hover:text-white"
          >
            {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            Theme
          </button>
          {can("admin") ? (
            <button
              type="button"
              onClick={() => quickBackup.mutate(undefined)}
              disabled={quickBackup.isPending}
              title="Create Backup Now"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[#334155] bg-transparent px-2 py-1 text-[11.5px] font-semibold text-[#cbd5e1] hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            >
              <HardDriveDownload className="h-3.5 w-3.5" />
              Backup
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate("/scan")}
              title="Scan QR / Barcode"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-[6px] border border-[#334155] bg-transparent px-2 py-1 text-[11.5px] font-semibold text-[#cbd5e1] hover:bg-white/[0.06] hover:text-white"
            >
              <ScanLine className="h-3.5 w-3.5" />
              Scan
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)] md:flex md:h-screen md:overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden w-[242px] shrink-0 border-r border-white/[0.07] md:block">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer (< 768px): stays off-screen until the ☰ button opens it */}
      <div
        className={cx("no-print fixed inset-0 z-50 md:hidden", menuOpen ? "pointer-events-auto" : "pointer-events-none")}
        aria-hidden={!menuOpen}
        onClick={() => setMenuOpen(false)}
      >
        <div className={cx("absolute inset-0 bg-[#0f172a]/60 transition-opacity duration-200", menuOpen ? "opacity-100" : "opacity-0")} />
        <aside
          className={cx(
            "absolute inset-y-0 left-0 w-[262px] max-w-[85vw] shadow-2xl transition-transform duration-200 ease-out",
            menuOpen ? "translate-x-0" : "-translate-x-full",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => setMenuOpen(false)}
            aria-label="Close menu"
            className="absolute right-3 top-4 rounded p-1 text-[#94a3b8] hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
          {sidebarContent}
        </aside>
      </div>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col md:overflow-hidden">
        <header className="no-print sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3 md:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3 md:gap-[18px]">
            <button className="rounded-md p-1.5 text-[var(--text)] hover:bg-[var(--surface-2)] md:hidden" onClick={() => setMenuOpen(true)} aria-label="Open menu">
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="m-0 whitespace-nowrap text-[17px] font-bold text-[var(--text)] md:text-[18px]">
              {pageTitleFor(location.pathname)}
            </h1>
            <div className="relative hidden max-w-[420px] flex-1 sm:block">
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  if (location.pathname === "/" && val.trim()) navigate("/items");
                }}
                placeholder="Search item code, name, Mfr part, location... (Ctrl+K)"
                className="w-full rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-[7px] pr-7 text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/30"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Quick search"
              className="ml-auto rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-2 text-[var(--muted)] sm:hidden"
            >
              <Search className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {can("operator") && (
              <>
                <Button variant="emerald" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setQuickTx("IN")}>
                  Stock IN
                </Button>
                <Button variant="rose" icon={<Minus className="h-3.5 w-3.5" />} onClick={() => setQuickTx("OUT")}>
                  Stock OUT
                </Button>
              </>
            )}
            {can("manager") && (
              <Button variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setQuickItem(true)}>
                New Item
              </Button>
            )}
            <Button variant="outline" icon={<Download className="h-3.5 w-3.5" />} onClick={() => download("/export/xlsx")} title="Export full Excel workbook">
              Excel
            </Button>
          </div>
        </header>

        <main className="ml-0 w-full min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 pb-24 md:px-5 md:pb-7 md:pt-[18px] print:overflow-visible print:p-0">
          <Outlet />
        </main>

        {/* Mobile bottom tab bar */}
        <nav className="no-print fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-[var(--border)] bg-[var(--surface)] pb-[env(safe-area-inset-bottom)] md:hidden">
          {MOBILE_TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === "/"}
              className={({ isActive }) => cx("flex flex-col items-center gap-0.5 py-2 text-[11px]", isActive ? "font-semibold text-[var(--primary)]" : "text-[var(--muted)]")}
            >
              {t.icon}
              {t.label}
            </NavLink>
          ))}
          <button onClick={() => setMenuOpen(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] text-[var(--muted)]">
            <Menu className="h-5 w-5" />
            More
          </button>
        </nav>
      </div>

      {quickTx && <TxForm open initialType={quickTx} onClose={() => setQuickTx(null)} />}
      {quickItem && (
        <ItemForm
          item={null}
          onClose={() => setQuickItem(false)}
          onSaved={(it) => navigate(`/items/${encodeURIComponent(it.item_code)}`)}
        />
      )}
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

/** Mobile / shortcut quick jump dialog. */
function CommandPalette({ onClose }: { onClose: () => void }) {
  const { can } = useAuth();
  const { data: items = [] } = useItems();
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const navigate = useNavigate();

  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    const pages = [...PRIMARY_NAV, ...ADMIN_NAV]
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
    <div className="no-print fixed inset-0 z-[100] flex items-start justify-center bg-[#0f172a]/60 p-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-xl overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_20px_50px_rgba(0,0,0,0.35)]">
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4">
          <Search className="h-4 w-4 text-[var(--muted)]" />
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
            className="h-12 flex-1 bg-transparent text-[13px] text-[var(--text)] focus:outline-none"
          />
        </div>
        <ul className="max-h-[50vh] overflow-y-auto py-1">
          {results.map((r, i) => (
            <li key={r.key}>
              <button onMouseEnter={() => setHi(i)} onClick={() => go(r.to)} className={cx("flex w-full items-center justify-between gap-3 px-4 py-2 text-left text-[13px]", i === hi && "bg-[#2563eb]/15")}>
                <span className="truncate">{r.label}</span>
                <span className="shrink-0 text-[11.5px] text-[var(--muted)]">{r.sub}</span>
              </button>
            </li>
          ))}
          {!results.length && <li className="px-4 py-6 text-center text-[13px] text-[var(--muted)]">Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
