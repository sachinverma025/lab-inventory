import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { useCoding, useItems, useSettings } from "../lib/hooks";
import type { Item } from "../lib/types";
import { cx } from "../lib/format";
import { Button, Card, Checkbox, Field, Input, PageHeader, Select, Spinner } from "../components/ui";
import { QR, itemUrl } from "../components/QR";

type Layout = "a4" | "thermal";

/**
 * Printable bin / box labels with a QR code that opens the item in the app.
 * - A4: 3 × 8 grid, fits common sticker sheets (70 × 37 mm).
 * - Thermal: one 50 × 25 mm label per page, for label printers.
 * Uses the browser's print dialog, so it works with any printer.
 */
export function LabelsPage() {
  const [params] = useSearchParams();
  const { data: items, isLoading } = useItems();
  const { data: coding } = useCoding();
  const { data: settings } = useSettings();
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
    return (items ?? []).filter((i) => (!cat || i.category_code === cat) && (!t || `${i.item_code} ${i.item_name} ${i.lab_location}`.toLowerCase().includes(t)));
  }, [items, cat, search]);
  const toPrint = (items ?? []).filter((i) => chosen.has(i.item_code)).flatMap((i) => Array.from({ length: copies }, () => i));

  const toggle = (code: string) => setChosen((s) => {
    const n = new Set(s);
    if (n.has(code)) n.delete(code);
    else n.add(code);
    return n;
  });

  if (isLoading) return <Spinner />;

  return (
    <>
      <div className="no-print">
        <PageHeader
          title="Labels"
          subtitle="Pick items, then print. The QR opens the item page on any phone."
          actions={<Button variant="primary" icon={<Printer className="h-4 w-4" />} disabled={!toPrint.length} onClick={() => window.print()}>Print {toPrint.length} label{toPrint.length === 1 ? "" : "s"}</Button>}
        />
        <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
          <Card title={`Items (${chosen.size} picked)`} actions={<><Button size="sm" variant="ghost" onClick={() => setChosen(new Set(filtered.map((i) => i.item_code)))}>All shown</Button><Button size="sm" variant="ghost" onClick={() => setChosen(new Set())}>None</Button></>}>
            <div className="mb-2 grid grid-cols-2 gap-2">
              <Input placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <Select value={cat} onChange={(e) => setCat(e.target.value)}>
                <option value="">All categories</option>
                {coding?.categories.map((c) => <option key={c.code} value={c.code}>{c.code}</option>)}
              </Select>
            </div>
            <div className="max-h-[55vh] space-y-1 overflow-y-auto">
              {filtered.map((i) => (
                <label key={i.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-sm hover:bg-slate-50 dark:hover:bg-slate-800">
                  <input type="checkbox" checked={chosen.has(i.item_code)} onChange={() => toggle(i.item_code)} />
                  <span className="font-mono text-xs text-brand-600">{i.item_code}</span>
                  <span className="truncate">{i.item_name}</span>
                </label>
              ))}
            </div>
          </Card>
          <Card title="Layout">
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Paper">
                <Select value={layout} onChange={(e) => setLayout(e.target.value as Layout)}>
                  <option value="a4">A4 sheet · 3 × 8</option>
                  <option value="thermal">Thermal · 50 × 25 mm</option>
                </Select>
              </Field>
              <Field label="Copies of each"><Input type="number" min={1} max={50} value={copies} onChange={(e) => setCopies(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} /></Field>
              <div className="flex items-end pb-2"><Checkbox label="Show location" checked={showLocation} onChange={setShowLocation} /></div>
              <div className="flex items-end pb-2" title="Category, unit, part number and which BOMs use it. A4 only: thermal labels are too small.">
                <Checkbox label="Show details" checked={showDetails} onChange={setShowDetails} />
              </div>
            </div>
            <div className="text-xs text-slate-500">Preview (first 6):</div>
            <div className="mt-2 flex flex-wrap gap-3">
              {toPrint.slice(0, 6).map((i, idx) => <LabelCard key={idx} item={i} showLocation={showLocation} showDetails={showDetails} footer={settings?.label_footer} layout={layout} />)}
              {!toPrint.length && <div className="text-sm text-slate-500">Pick items on the left.</div>}
            </div>
          </Card>
        </div>
      </div>

      {/* Only this part prints. Sizes are in mm so they match real label stock. */}
      <div className="hidden print:block">
        <style>{layout === "a4" ? "@page { size: A4; margin: 10mm 0 }" : "@page { size: 50mm 25mm; margin: 0 }"}</style>
        <div className={cx(layout === "a4" && "grid grid-cols-3 justify-items-center gap-y-0")}>
          {toPrint.map((i, idx) => <LabelCard key={idx} item={i} showLocation={showLocation} showDetails={showDetails} footer={settings?.label_footer} layout={layout} />)}
        </div>
      </div>
    </>
  );
}

function LabelCard({ item, showLocation, showDetails, footer, layout }: { item: Item; showLocation: boolean; showDetails: boolean; footer?: string; layout: Layout }) {
  const a4 = layout === "a4";
  // Extra lines like the original app's labels. Only on A4: a 50 × 25 mm thermal label has no room.
  const details = a4 && showDetails;
  return (
    <div
      className="flex items-center gap-2 overflow-hidden border border-dashed border-slate-300 bg-white text-black print:border-0"
      style={a4 ? { width: "70mm", height: "37mm", padding: "3mm", breakInside: "avoid" } : { width: "50mm", height: "25mm", padding: "1.5mm", breakAfter: "page" }}
    >
      <QR text={itemUrl(item.item_code)} size={a4 ? 100 : 80} className="shrink-0" />
      <div className="min-w-0 leading-tight">
        <div className="font-mono font-bold" style={{ fontSize: a4 ? "11pt" : "8pt" }}>{item.item_code}</div>
        <div className="line-clamp-2" style={{ fontSize: a4 ? "8pt" : "6pt" }}>{item.item_name}</div>
        {details && (
          <div className="mt-0.5 truncate" style={{ fontSize: "6.5pt" }}>
            {[item.category_name, item.unit, item.mfr_part_no && `P/N ${item.mfr_part_no}`].filter(Boolean).join(" · ")}
          </div>
        )}
        {details && item.used_in && <div className="truncate" style={{ fontSize: "6.5pt" }}>BOM: {item.used_in}</div>}
        {showLocation && item.lab_location && <div className="mt-0.5" style={{ fontSize: a4 ? "7pt" : "5.5pt" }}>Loc: {item.lab_location}</div>}
        {footer && <div className="mt-0.5 text-slate-500" style={{ fontSize: a4 ? "6pt" : "5pt" }}>{footer}</div>}
      </div>
    </div>
  );
}
