// Formatting helpers. Indian number grouping (1,23,456) because that's what the lab uses.

const numFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const num = (n: number | null | undefined) => (n === null || n === undefined ? "—" : numFmt.format(n));

let currency = "₹";
export const setCurrency = (c: string) => (currency = c || "₹");
export const money = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${currency}${moneyFmt.format(n)}`);

/**
 * "2026-12-02" -> "02-12-26" (dd-mm-yy, as in the original app).
 * The API stores ISO dates, which sort correctly; this is display only.
 */
export function date(s: string | null | undefined): string {
  if (!s) return "—";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1].slice(2)}` : s;
}

/** Timestamps come from the server in UTC without a zone marker; show them in the viewer's time. */
export function dateTime(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export const bytes = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
