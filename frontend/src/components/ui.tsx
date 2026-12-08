/**
 * Shared UI kit matching the original CRPA desktop/web suite look & feel
 * while staying accessible, dark-mode aware, and mobile-friendly.
 */
import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TdHTMLAttributes, type TextareaHTMLAttributes, type ThHTMLAttributes } from "react";
import { Loader2, X, Inbox, Eye, EyeOff } from "lucide-react";
import { cx } from "../lib/format";

// --------------------------------------------------------------------------- buttons

type Variant = "primary" | "emerald" | "rose" | "amber" | "secondary" | "outline" | "danger" | "ghost";
const variants: Record<Variant, string> = {
  primary: "bg-[var(--primary)] text-white border-transparent hover:brightness-95",
  emerald: "bg-[var(--emerald)] text-white border-transparent hover:brightness-95",
  rose: "bg-[var(--rose)] text-white border-transparent hover:brightness-95",
  danger: "bg-[var(--rose)] text-white border-transparent hover:brightness-95",
  amber: "bg-[var(--amber)] text-white border-transparent hover:brightness-95",
  secondary: "bg-[var(--surface)] text-[var(--text)] border-[var(--border)] hover:brightness-95",
  outline: "bg-[var(--surface)] text-[var(--text)] border-[var(--border)] hover:brightness-95",
  ghost: "bg-transparent text-[var(--text)] border-[var(--border)] hover:bg-[var(--surface-2)]",
};

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "outline", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={rest.type ?? "button"}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap border font-semibold transition-[filter,background-color] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563eb]/40 disabled:cursor-not-allowed disabled:opacity-55",
        size === "sm" ? "rounded-[6px] px-[9px] py-[4px] text-[11.5px] leading-tight" : "rounded-[8px] px-[13px] py-[7px] text-[12.5px] leading-tight",
        variants[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
});

// --------------------------------------------------------------------------- form fields

const fieldBase =
  "rounded-[7px] border border-[var(--border)] bg-[var(--surface)] px-[10px] py-[7px] text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/30 disabled:opacity-60";

const hasWidthClass = (c?: string) => !!c && /\bw-(auto|full|\d+|\[)/.test(c);

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cx(!hasWidthClass(className) && "w-full", fieldBase, className)} {...rest} />;
});

/** Password box with an eye button to show / hide what is typed. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type">>(function PasswordInput({ className, ...rest }, ref) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative w-full">
      <Input ref={ref} type={show ? "text" : "password"} className={cx("pr-10", className)} {...rest} />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? "Hide password" : "Show password"}
        title={show ? "Hide password" : "Show password"}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-lg text-[var(--muted)] hover:text-[var(--text)]"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(!hasWidthClass(className) && "w-full", fieldBase, className)} rows={3} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={cx(!hasWidthClass(className) && "w-full", fieldBase, "pr-7", className)} {...rest}>
      {children}
    </select>
  );
});

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1", className)}>
      <span className="text-[12px] font-semibold text-[var(--muted)]">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-[var(--muted)]">{hint}</span>}
    </label>
  );
}

export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-[var(--text)]">
      <input type="checkbox" className="h-4 w-4 rounded border-[var(--border)] text-[var(--primary)] focus:ring-[var(--primary)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

// --------------------------------------------------------------------------- layout pieces

export function Card({ title, subtitle, actions, children, className, padded = true }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={cx("rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] shadow-[var(--shadow)]", padded ? "p-4" : "overflow-hidden", className)}>
      {(title || actions) && (
        <header className={cx("flex flex-wrap items-center justify-between gap-3", padded ? "mb-3" : "border-b border-[var(--border)] px-4 py-3")}>
          <div>
            <h2 className="m-0 text-[15px] font-bold text-[var(--text)]">{title}</h2>
            {subtitle && <div className="mt-0.5 text-[12px] text-[var(--muted)]">{subtitle}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </header>
      )}
      <div>{children}</div>
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="m-0 text-[15px] font-bold text-[var(--text)]">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[12px] text-[var(--muted)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, tone = "default", sub, onClick }: { label: string; value: ReactNode; tone?: "default" | "good" | "warn" | "bad" | "info"; sub?: ReactNode; onClick?: () => void }) {
  const tones = {
    default: "text-[var(--text)]",
    good: "text-[var(--emerald)]",
    warn: "text-[var(--amber)]",
    bad: "text-[var(--rose)]",
    info: "text-[var(--primary)]",
  };
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      onClick={onClick}
      className={cx(
        "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)]",
        onClick && "cursor-pointer transition hover:border-[var(--primary)]",
      )}
    >
      <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">{label}</div>
      <div className={cx("mt-1 text-[24px] font-extrabold leading-tight tabular-nums", tones[tone])}>{value}</div>
      {sub && <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">{sub}</div>}
    </Tag>
  );
}

const badgeTones: Record<string, string> = {
  green: "bg-[var(--emerald-soft)] text-[var(--emerald-text)]",
  amber: "bg-[var(--amber-soft)] text-[var(--amber-text)]",
  red: "bg-[var(--rose-soft)] text-[var(--rose-text)]",
  blue: "bg-[#2563eb]/15 text-[#2563eb] dark:text-[#60a5fa]",
  gray: "bg-[var(--surface-2)] text-[var(--muted)] border border-[var(--border)]",
  purple: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
};

export function Badge({ tone = "gray", children }: { tone?: keyof typeof badgeTones; children: ReactNode }) {
  return <span className={cx("inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[0.3px]", badgeTones[tone])}>{children}</span>;
}

/** Maps every status string the API uses to the original app's semantic pill tones. */
export function StatusBadge({ status }: { status: string }) {
  const tone =
    {
      "IN STOCK": "green", OK: "green", "READY TO BUILD": "green", READY: "green", RECEIVED: "green", IN: "green",
      "LOW STOCK": "amber", PARTIAL: "amber", ORDERED: "amber", DRAFT: "amber", EMPTY: "gray", CANCELLED: "gray",
      "OUT OF STOCK": "red", SHORT: "red", SHORTAGE: "red", OUT: "red", NEGATIVE: "red", "RETIRED ITEMS": "red", "CAN'T BUILD": "red", "NOT ENOUGH": "red",
    }[status] ?? "gray";
  return <Badge tone={tone as keyof typeof badgeTones}>{status}</Badge>;
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-[var(--muted)]">
      <Loader2 className="h-4 w-4 animate-spin" /> {label}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg bg-[var(--surface-2)] px-4 py-8 text-center">
      <Inbox className="mb-2 h-7 w-7 text-[var(--muted)] opacity-60" />
      <div className="text-[13.5px] font-semibold text-[var(--text)]">{title}</div>
      {children && <div className="mt-1 max-w-md text-[12.5px] text-[var(--muted)]">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <div className="rounded-lg border border-[var(--rose)]/30 bg-[var(--rose-soft)] px-3 py-2 text-[12.5px] font-medium text-[var(--rose-text)]">
      {error instanceof Error ? error.message : String(error)}
    </div>
  );
}

// --------------------------------------------------------------------------- tables

/** Bordered table wrapper matching `.table-wrap` from the original UI. */
export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("max-w-full overflow-x-auto rounded-[8px] border border-[var(--border)]", className)}>
      <table className="w-full border-collapse text-[12.5px]">{children}</table>
    </div>
  );
}
export const Th = ({ children, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) => (
  <th
    className={cx("sticky top-0 z-10 whitespace-nowrap border-b border-[var(--border)] bg-[var(--surface-2)] px-[10px] py-[9px] text-left font-bold text-[var(--muted)]", className)}
    {...rest}
  >
    {children}
  </th>
);
export const Td = ({ children, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) => (
  <td className={cx("border-b border-[var(--border)] px-[10px] py-[8px] align-middle", className)} {...rest}>
    {children}
  </td>
);

// --------------------------------------------------------------------------- modal

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Callers usually pass an inline onClose, which is a new function on every
  // render. Keep it in a ref so the effect below runs only when the dialog
  // opens; otherwise every keystroke re-focused the first input.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    document.addEventListener("keydown", onKey);
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>("input:not([type=hidden]),select,textarea")?.focus(), 30);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-[100] grid place-items-center bg-[#0f172a]/60 p-3 sm:p-5" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className={cx(
          "flex max-h-[90vh] w-full flex-col rounded-[12px] border border-[var(--border)] bg-[var(--surface)] shadow-[0_20px_50px_rgba(0,0,0,0.35)]",
          wide ? "max-w-[780px]" : "max-w-[680px]",
        )}
      >
        <header className="flex items-center justify-between border-b border-[var(--border)] px-[18px] py-[14px]">
          <h3 className="m-0 text-[16px] font-bold text-[var(--text)]">{title}</h3>
          <button onClick={onClose} aria-label="Close" className="text-[var(--muted)] hover:text-[var(--text)]">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-[18px] py-[16px]">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-[var(--border)] px-[18px] py-[12px]">{footer}</footer>}
      </div>
    </div>
  );
}

/** "Are you sure?" with the consequence spelled out. */
export function Confirm({ open, title, body, confirmLabel = "Confirm", danger, loading, onConfirm, onClose }: { open: boolean; title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant={danger ? "rose" : "primary"} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-[13px] text-[var(--text)]">{body}</div>
    </Modal>
  );
}

/** Pill-button tabs matching `.tabs` / `.tab-btn` from the original app. */
export function Tabs<T extends string>({ value, onChange, tabs, right }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[]; right?: ReactNode }) {
  return (
    <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          className={cx(
            "cursor-pointer rounded-[8px] border px-[14px] py-[7px] text-[13px] font-semibold transition-colors",
            value === t.id
              ? "border-[var(--primary)] bg-[var(--primary)] text-white"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)]",
          )}
        >
          {t.label}
        </button>
      ))}
      {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
    </div>
  );
}
