import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { api } from "../lib/api";
import { useCoding, useItems, useSettings } from "../lib/hooks";
import type { Bom, Item } from "../lib/types";
import { cx } from "../lib/format";
import { Button, Card, Checkbox, Input, Select, Spinner } from "../components/ui";
import { QR, itemUrl } from "../components/QR";

type Layout = "a4" | "thermal";

/**
 * Printable bin / box labels with QR codes that open the item in the app.
 * Combines the old app's quick BOM pickers & chip grid with QR labels and exact mm print sizing.
 */
export function LabelsPage() {
  const [params] = useSearchParams();
  const { data: items = [], isLoading } = useItems();
  const { data: coding } = useCoding();
  const { data: settings } = useSettings();
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });

  const [layout, setLayout] = useState<Layout>("a4");
  const [cat, setCat] = useState("");
  const [search, setSearch] = useState("");
  const [copies, setCopies] = useState(1);
  const [showLocation, setShowLocation] = useState(true);
  const [showDetails, setShowDetails] = useState(true);

  const preset = params.get("codes")?.split(",").filter(Boolean);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(preset ?? []));

  const filtered = useMemo(() => {
    const t = search.toLowerCase();
    return items.filter((i) => (!cat || i.category_code === cat) && (!t || `${i.item_code} ${i.item_name} ${i.lab_location}`.toLowerCase().includes(t)));
  }, [items, cat, search]);

  const toPrint = items.filter((i) => chosen.has(i.item_code)).flatMap((i) => Array.from({ length: copies }, () => i));

  const toggle = (code: string) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });

  if (isLoading) return <Spinner />;

  return (
    <>
      <div className="no-print">
        <Card className="mb-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setChosen(new Set(filtered.map((i) => i.item_code)))}>
              Select All ({filtered.length})
            </Button>
            {boms.map((b) => (
              <Button
                key={b.id}
                size="sm"
                variant="outline"
                onClick={() => setChosen(new Set(items.filter((x) => (x.bom_qtys?.[b.name] ?? 0) > 0).map((x) => x.item_code)))}
              >
                {b.name} BOM
              </Button>
            ))}
            <Button size="sm" variant="outline" onClick={() => setChosen(new Set())}>
              Clear
            </Button>

            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Select value={layout} onChange={(e) => setLayout(e.target.value as Layout)} className="w-auto">
                <option value="a4">A4 3-Column Sticker Grid</option>
                <option value="thermal">Thermal Bin Labels (50×25mm)</option>
              </Select>
              <Button variant="primary" icon={<Printer className="h-3.5 w-3.5" />} disabled={!toPrint.length} onClick={() => window.print()}>
                Print {toPrint.length} Label(s)
              </Button>
            </div>
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <Input placeholder="Filter items…" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-[220px]" />
            <Select value={cat} onChange={(e) => setCat(e.target.value)} className="w-auto">
              <option value="">All Categories</option>
              {coding?.categories.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
              Copies:
              <Input
                type="number"
                min={1}
                max={50}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="w-16"
              />
            </label>
            <Checkbox label="Show location" checked={showLocation} onChange={setShowLocation} />
            <Checkbox label="Show details (A4)" checked={showDetails} onChange={setShowDetails} />
          </div>

          <div className="flex max-h-[170px] flex-wrap gap-1.5 overflow-auto rounded-[8px] border border-[var(--border)] p-2">
            {filtered.map((x) => (
              <label
                key={x.id}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] bg-[var(--surface-2)] px-2 py-[3px] text-[11.5px] hover:brightness-95"
              >
                <input type="checkbox" checked={chosen.has(x.item_code)} onChange={() => toggle(x.item_code)} />
                <span className="font-mono font-semibold">{x.item_code}</span>
                <span className="max-w-[140px] truncate text-[var(--muted)]">{x.item_name}</span>
              </label>
            ))}
          </div>
        </Card>

        <Card title={`Label Preview (${toPrint.length} label${toPrint.length === 1 ? "" : "s"})`}>
          {!toPrint.length ? (
            <div className="py-6 text-center text-[13px] text-[var(--muted)]">
              Select items or click a BOM button above to preview printable bin labels.
            </div>
          ) : (
            <div
              className={cx(
                "grid gap-3",
                layout === "thermal" ? "grid-cols-[repeat(auto-fill,minmax(230px,240px))]" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
              )}
            >
              {toPrint.slice(0, 48).map((i, idx) => (
                <LabelCard key={idx} item={i} showLocation={showLocation} showDetails={showDetails} footer={settings?.label_footer} layout={layout} preview />
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Print-only output sized in exact mm */}
      <div className="hidden print:block">
        <style>{layout === "a4" ? "@page { size: A4; margin: 10mm 0 }" : "@page { size: 50mm 25mm; margin: 0 }"}</style>
        <div className={cx(layout === "a4" && "grid grid-cols-3 justify-items-center gap-y-0")}>
          {toPrint.map((i, idx) => (
            <LabelCard key={idx} item={i} showLocation={showLocation} showDetails={showDetails} footer={settings?.label_footer} layout={layout} />
          ))}
        </div>
      </div>
    </>
  );
}

function LabelCard({
  item,
  showLocation,
  showDetails,
  footer,
  layout,
  preview,
}: {
  item: Item;
  showLocation: boolean;
  showDetails: boolean;
  footer?: string;
  layout: Layout;
  preview?: boolean;
}) {
  const a4 = layout === "a4";
  const details = a4 && showDetails;
  return (
    <div
      className={cx(
        "flex items-center gap-2.5 overflow-hidden rounded-[8px] border-[1.5px] border-dashed border-[#94a3b8] bg-white text-[#0f172a] print:rounded-none print:border print:border-[#334155]",
        preview ? "p-2.5" : "",
      )}
      style={
        preview
          ? undefined
          : a4
            ? { width: "70mm", height: "37mm", padding: "3mm", breakInside: "avoid" }
            : { width: "50mm", height: "25mm", padding: "1.5mm", breakAfter: "page" }
      }
    >
      <QR text={itemUrl(item.item_code)} size={preview ? (a4 ? 64 : 52) : a4 ? 100 : 80} className="shrink-0" />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="font-mono font-extrabold text-[#0f172a]" style={{ fontSize: preview ? "13.5px" : a4 ? "11pt" : "8pt" }}>
          {item.item_code}
        </div>
        <div className="mt-0.5 line-clamp-2 font-semibold" style={{ fontSize: preview ? "11.5px" : a4 ? "8pt" : "6pt" }}>
          {item.item_name}
        </div>
        {details && (
          <div className="mt-0.5 truncate text-[#475569]" style={{ fontSize: preview ? "10.5px" : "6.5pt" }}>
            {[item.category_name || item.category_code, item.unit, item.mfr_part_no && `Mfr: ${item.mfr_part_no}`].filter(Boolean).join(" · ")}
          </div>
        )}
        {details && item.used_in && item.used_in !== "-" && (
          <div className="truncate text-[#475569]" style={{ fontSize: preview ? "10.5px" : "6.5pt" }}>
            BOM: {item.used_in}
          </div>
        )}
        {showLocation && item.lab_location && (
          <div className="mt-0.5 text-[#475569]" style={{ fontSize: preview ? "10.5px" : a4 ? "7pt" : "5.5pt" }}>
            Loc: <strong>{item.lab_location}</strong>
          </div>
        )}
        {footer && (
          <div className="mt-0.5 text-[#64748b]" style={{ fontSize: preview ? "9.5px" : a4 ? "6pt" : "5pt" }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
