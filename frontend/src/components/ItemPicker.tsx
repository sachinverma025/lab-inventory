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
        className="w-full rounded-[7px] border border-[var(--border)] bg-[var(--surface)] px-[10px] py-[7px] text-[13px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[#2563eb]/30"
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
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-[8px] border border-[var(--border)] bg-[var(--surface)] py-1 shadow-lg">
          {matches.map((i, idx) => (
            <li key={i.id}>
              <button
                type="button"
                onMouseDown={(e) => (e.preventDefault(), pick(i))}
                className={cx("flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[12.5px]", idx === hi ? "bg-[#2563eb]/15 text-[var(--text)]" : "hover:bg-[var(--surface-2)]")}
              >
                <span className="min-w-0 truncate">
                  <span className="font-mono font-semibold text-[var(--primary)]">{i.item_code}</span>{" "}
                  <span>{i.item_name}</span>
                </span>
                <span className="shrink-0 text-[11.5px] text-[var(--muted)] tabular-nums">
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
