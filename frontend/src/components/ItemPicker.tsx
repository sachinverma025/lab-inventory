import { useMemo, useRef, useState } from "react";
import { useItems } from "../lib/hooks";
import type { Item } from "../lib/types";
import { cx, num } from "../lib/format";

/**
 * Type-to-search item chooser: matches code, name, part number or location.
 * Shows current stock next to each match so people pick the right one.
 */
export function ItemPicker({ value, onChange, autoFocus, placeholder = "Search item code or name…" }: { value: string; onChange: (code: string, item?: Item) => void; autoFocus?: boolean; placeholder?: string }) {
  const { data: items = [] } = useItems();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = items.find((i) => i.item_code === value);

  const matches = useMemo(() => {
    const t = text.trim().toLowerCase();
    if (!t) return items.slice(0, 30);
    return items
      .filter((i) => [i.item_code, i.item_name, i.mfr_part_no, i.lab_location].some((f) => f?.toLowerCase().includes(t)))
      .slice(0, 30);
  }, [items, text]);

  const pick = (i: Item) => {
    onChange(i.item_code, i);
    setText("");
    setOpen(false);
  };

  return (
    <div className="relative">
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 dark:border-slate-700 dark:bg-slate-900"
        placeholder={selected ? `${selected.item_code} — ${selected.item_name}` : placeholder}
        value={open ? text : selected ? `${selected.item_code} — ${selected.item_name}` : text}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") (e.preventDefault(), setHi((h) => Math.min(h + 1, matches.length - 1)));
          if (e.key === "ArrowUp") (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
          if (e.key === "Enter" && open && matches[hi]) (e.preventDefault(), pick(matches[hi]));
        }}
      />
      {open && matches.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {matches.map((i, idx) => (
            <li key={i.id}>
              <button
                type="button"
                onMouseDown={(e) => (e.preventDefault(), pick(i))}
                className={cx("flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm", idx === hi ? "bg-brand-50 dark:bg-slate-800" : "hover:bg-slate-50 dark:hover:bg-slate-800")}
              >
                <span className="min-w-0">
                  <span className="font-mono text-xs text-brand-600">{i.item_code}</span> <span className="truncate">{i.item_name}</span>
                </span>
                <span className="shrink-0 text-xs text-slate-500 tabular-nums">
                  {num(i.current_stock)} {i.unit}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
