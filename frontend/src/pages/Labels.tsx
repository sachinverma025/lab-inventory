import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { api } from "../lib/api";
import { useCoding, useItems, useSettings } from "../lib/hooks";
import type { Bom, Item } from "../lib/types";
import { cx } from "../lib/format";
import { Button, Card, Checkbox, Input, Select, Spinner } from "../components/ui";
import { QR, itemUrl } from "../components/QR";

type PresetId = "a4-3x8" | "a4-2x5" | "a4-3x7" | "a4-4x10" | "a4-custom" | "thermal";

interface LabelSize {
  widthMm: number;
  heightMm: number;
  gapMm: number;
  marginMm: number;
}

const PRESETS: { id: PresetId; label: string; size: LabelSize }[] = [
  { id: "a4-3x8", label: "A4 Sticker Sheet 3×8 (70×37 mm)", size: { widthMm: 70, heightMm: 37, gapMm: 0, marginMm: 0 } },
  { id: "a4-3x7", label: "A4 Medium Cut (60×35 mm)", size: { widthMm: 60, heightMm: 35, gapMm: 3, marginMm: 8 } },
  { id: "a4-2x5", label: "A4 Large Bin (92×50 mm)", size: { widthMm: 92, heightMm: 50, gapMm: 4, marginMm: 8 } },
  { id: "a4-4x10", label: "A4 Compact (45×25 mm)", size: { widthMm: 45, heightMm: 25, gapMm: 3, marginMm: 8 } },
  { id: "a4-custom", label: "A4 Custom Size (mm)", size: { widthMm: 60, heightMm: 35, gapMm: 3, marginMm: 8 } },
  { id: "thermal", label: "Thermal Roll (50×25 mm)", size: { widthMm: 50, heightMm: 25, gapMm: 0, marginMm: 0 } },
];

const PREFS_KEY = "labinv-label-prefs";

interface TextSizes {
  code: number;
  name: number;
  details: number;
  location: number;
}

const DEFAULT_TEXT_SIZES: TextSizes = { code: 100, name: 100, details: 100, location: 100 };

interface SavedPrefs {
  preset: PresetId;
  custom: LabelSize;
  textSizes: TextSizes;
  showLocation: boolean;
  showDetails: boolean;
  showBorder: boolean;
}

function loadPrefs(): SavedPrefs {
  const fallback: SavedPrefs = {
    preset: "a4-3x8",
    custom: { widthMm: 60, heightMm: 35, gapMm: 3, marginMm: 8 },
    textSizes: { ...DEFAULT_TEXT_SIZES },
    showLocation: true,
    showDetails: true,
    showBorder: true,
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<SavedPrefs> & { textScale?: number };
    const validPreset = PRESETS.some((x) => x.id === p.preset) ? (p.preset as PresetId) : fallback.preset;
    const legacy = clamp(Number(p.textScale) || 100, 50, 180);
    return {
      preset: validPreset,
      custom: {
        widthMm: clamp(Number(p.custom?.widthMm) || 60, 20, 200),
        heightMm: clamp(Number(p.custom?.heightMm) || 35, 14, 280),
        gapMm: clamp(Number(p.custom?.gapMm ?? 3), 0, 20),
        marginMm: clamp(Number(p.custom?.marginMm ?? 8), 0, 25),
      },
      textSizes: {
        code: clamp(Number(p.textSizes?.code) || legacy, 50, 180),
        name: clamp(Number(p.textSizes?.name) || legacy, 50, 180),
        details: clamp(Number(p.textSizes?.details) || legacy, 50, 180),
        location: clamp(Number(p.textSizes?.location) || legacy, 50, 180),
      },
      showLocation: p.showLocation ?? true,
      showDetails: p.showDetails ?? true,
      showBorder: p.showBorder ?? true,
    };
  } catch {
    return fallback;
  }
}

function mmInput(raw: string, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  return raw.trim() === "" || !Number.isFinite(n) ? fallback : clamp(n, min, max);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
}

function a4GridInfo(s: LabelSize) {
  const usableW = Math.max(20, 210 - s.marginMm * 2);
  const usableH = Math.max(14, 297 - s.marginMm * 2);
  const cols = Math.max(1, Math.floor((usableW + s.gapMm) / (s.widthMm + s.gapMm)));
  const rows = Math.max(1, Math.floor((usableH + s.gapMm) / (s.heightMm + s.gapMm)));
  return { cols, rows, perPage: cols * rows };
}

/**
 * Printable bin / box labels with QR codes that open the item in the app.
 * Supports A4 preset sheets, custom mm dimensions for A4 printing, and thermal labels.
 */
export function LabelsPage() {
  const [params] = useSearchParams();
  const { data: items = [], isLoading } = useItems();
  const { data: coding } = useCoding();
  const { data: settings } = useSettings();
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });

  const initial = useMemo(() => loadPrefs(), []);
  const [preset, setPreset] = useState<PresetId>(initial.preset);
  const [custom, setCustom] = useState<LabelSize>(initial.custom);
  const [draft, setDraft] = useState(() => ({
    widthMm: String(initial.custom.widthMm),
    heightMm: String(initial.custom.heightMm),
    gapMm: String(initial.custom.gapMm),
    marginMm: String(initial.custom.marginMm),
  }));
  const [cat, setCat] = useState("");
  const [search, setSearch] = useState("");
  const [copies, setCopies] = useState(1);
  const [textSizes, setTextSizes] = useState<TextSizes>(initial.textSizes);
  const [showLocation, setShowLocation] = useState(initial.showLocation);
  const [showDetails, setShowDetails] = useState(initial.showDetails);
  const [showBorder, setShowBorder] = useState(initial.showBorder);

  useEffect(() => {
    try {
      const payload: SavedPrefs = { preset, custom, textSizes, showLocation, showDetails, showBorder };
      localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      /* ignore private mode */
    }
  }, [preset, custom, textSizes, showLocation, showDetails, showBorder]);

  const setTextField = (key: keyof TextSizes, value: number) =>
    setTextSizes((prev) => ({ ...prev, [key]: clamp(value, 50, 180) }));

  const activeSize: LabelSize = useMemo(() => {
    if (preset === "a4-custom") return custom;
    return PRESETS.find((p) => p.id === preset)?.size ?? PRESETS[0].size;
  }, [preset, custom]);

  const isThermal = preset === "thermal";
  const a4Grid = useMemo(() => a4GridInfo(activeSize), [activeSize]);

  const presetCodes = params.get("codes")?.split(",").filter(Boolean);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(presetCodes ?? []));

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

  const setCustomField = (key: keyof LabelSize, raw: string, min: number, max: number) => {
    setDraft((d) => ({ ...d, [key]: raw }));
    const n = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(n) && n >= min && n <= max) {
      setCustom((prev) => ({ ...prev, [key]: n }));
    }
  };

  const commitCustomField = (key: keyof LabelSize, min: number, max: number) => {
    const val = mmInput(draft[key], min, max, custom[key]);
    setCustom((prev) => ({ ...prev, [key]: val }));
    setDraft((d) => ({ ...d, [key]: String(val) }));
  };

  const applyQuickSize = (w: number, h: number) => {
    setCustom((prev) => ({ ...prev, widthMm: w, heightMm: h }));
    setDraft((d) => ({ ...d, widthMm: String(w), heightMm: String(h) }));
  };

  if (isLoading) return <Spinner />;

  // Effective A4 vertical page margin (0.5mm when 0mm chosen so 296mm 3x8 grid fits on 1 A4 page).
  const pageMargin = preset === "a4-3x8" ? "0.5mm 0" : `${activeSize.marginMm}mm`;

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
              <Select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)} className="w-auto" aria-label="Label size preset">
                {PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
              <Button variant="primary" icon={<Printer className="h-3.5 w-3.5" />} disabled={!toPrint.length} onClick={() => window.print()}>
                Print {toPrint.length} Label(s)
              </Button>
            </div>
          </div>

          {preset === "a4-custom" && (
            <div className="mb-3 flex flex-wrap items-end gap-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
              <label className="flex flex-col gap-1 text-[11.5px] text-[var(--muted)]">
                Width (mm)
                <Input
                  type="number"
                  min={20}
                  max={200}
                  step={1}
                  value={draft.widthMm}
                  onChange={(e) => setCustomField("widthMm", e.target.value, 20, 200)}
                  onBlur={() => commitCustomField("widthMm", 20, 200)}
                  className="w-20"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-[var(--muted)]">
                Height (mm)
                <Input
                  type="number"
                  min={14}
                  max={280}
                  step={1}
                  value={draft.heightMm}
                  onChange={(e) => setCustomField("heightMm", e.target.value, 14, 280)}
                  onBlur={() => commitCustomField("heightMm", 14, 280)}
                  className="w-20"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-[var(--muted)]">
                Gap (mm)
                <Input
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={draft.gapMm}
                  onChange={(e) => setCustomField("gapMm", e.target.value, 0, 20)}
                  onBlur={() => commitCustomField("gapMm", 0, 20)}
                  className="w-20"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11.5px] text-[var(--muted)]">
                A4 Margin (mm)
                <Input
                  type="number"
                  min={0}
                  max={25}
                  step={1}
                  value={draft.marginMm}
                  onChange={(e) => setCustomField("marginMm", e.target.value, 0, 25)}
                  onBlur={() => commitCustomField("marginMm", 0, 25)}
                  className="w-20"
                />
              </label>
              <div className="flex flex-wrap items-center gap-1.5 pb-1 text-[12px] text-[var(--muted)]">
                <span>
                  Fits <strong className="text-[var(--text)]">{a4Grid.cols} × {a4Grid.rows} = {a4Grid.perPage}</strong> labels / A4 page
                </span>
                <div className="flex gap-1">
                  {[
                    { name: "40×20", w: 40, h: 20 },
                    { name: "50×25", w: 50, h: 25 },
                    { name: "70×37", w: 70, h: 37 },
                    { name: "95×50", w: 95, h: 50 },
                  ].map((q) => (
                    <button
                      key={q.name}
                      type="button"
                      onClick={() => applyQuickSize(q.w, q.h)}
                      className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text)] hover:border-[var(--primary)]"
                    >
                      {q.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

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
            <Checkbox label="Show details" checked={showDetails} onChange={setShowDetails} />
            {!isThermal && <Checkbox label="Cut borders" checked={showBorder} onChange={setShowBorder} />}
          </div>

          <div className="mb-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-2.5">
            <div className="mb-2 flex items-center justify-between text-[11.5px] font-semibold text-[var(--muted)]">
              <span>Sticker Text Sizes (click % to reset)</span>
              {(textSizes.code !== 100 || textSizes.name !== 100 || textSizes.details !== 100 || textSizes.location !== 100) && (
                <button
                  type="button"
                  onClick={() => setTextSizes({ ...DEFAULT_TEXT_SIZES })}
                  className="text-[11px] font-semibold text-[var(--primary)] hover:underline"
                >
                  Reset All (100%)
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {(
                [
                  { key: "code", label: "Item Code" },
                  { key: "name", label: "Item Name" },
                  { key: "details", label: "Details / BOM", hidden: isThermal || !showDetails },
                  { key: "location", label: "Location / Footer" },
                ] as { key: keyof TextSizes; label: string; hidden?: boolean }[]
              )
                .filter((x) => !x.hidden)
                .map(({ key, label }) => {
                  const val = textSizes[key];
                  return (
                    <div key={key} className="flex items-center justify-between gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[11.5px]">
                      <span className="shrink-0 font-medium text-[var(--text)]">{label}</span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setTextField(key, val - 10)}
                          disabled={val <= 50}
                          aria-label={`Decrease ${label} size`}
                          className="h-6 w-6 rounded border border-[var(--border)] bg-[var(--surface-2)] font-bold text-[var(--text)] hover:border-[var(--primary)] disabled:opacity-40"
                        >
                          −
                        </button>
                        <input
                          type="range"
                          min={50}
                          max={180}
                          step={5}
                          value={val}
                          onChange={(e) => setTextField(key, Number(e.target.value))}
                          aria-label={`${label} text size`}
                          className="w-16 accent-[var(--primary)]"
                        />
                        <button
                          type="button"
                          onClick={() => setTextField(key, val + 10)}
                          disabled={val >= 180}
                          aria-label={`Increase ${label} size`}
                          className="h-6 w-6 rounded border border-[var(--border)] bg-[var(--surface-2)] font-bold text-[var(--text)] hover:border-[var(--primary)] disabled:opacity-40"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => setTextField(key, 100)}
                          title={`Reset ${label} to 100%`}
                          className="min-w-[2.9rem] rounded border border-[var(--border)] bg-[var(--surface-2)] px-1 py-0.5 text-center font-mono text-[11px] font-semibold text-[var(--text)] hover:border-[var(--primary)]"
                        >
                          {val}%
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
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

        <Card
          title={`Label Preview (${toPrint.length} label${toPrint.length === 1 ? "" : "s"})`}
          subtitle={
            isThermal
              ? "50 × 25 mm thermal roll"
              : `${activeSize.widthMm} × ${activeSize.heightMm} mm · ${a4Grid.cols} × ${a4Grid.rows} (${a4Grid.perPage} per A4 sheet)`
          }
        >
          {!toPrint.length ? (
            <div className="py-6 text-center text-[13px] text-[var(--muted)]">
              Select items or click a BOM button above to preview printable bin labels.
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              {toPrint.slice(0, 48).map((i, idx) => (
                <LabelCard
                  key={idx}
                  item={i}
                  size={activeSize}
                  textSizes={textSizes}
                  showLocation={showLocation}
                  showDetails={showDetails}
                  showBorder={showBorder}
                  footer={settings?.label_footer}
                  isThermal={isThermal}
                  preview
                />
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Print-only output sized in exact mm */}
      <div className="hidden print:block">
        <style>{isThermal ? "@page { size: 50mm 25mm; margin: 0 }" : `@page { size: A4 portrait; margin: ${pageMargin} }`}</style>
        <div
          style={
            isThermal
              ? undefined
              : {
                  display: "grid",
                  gridTemplateColumns: `repeat(${a4Grid.cols}, ${activeSize.widthMm}mm)`,
                  gap: `${activeSize.gapMm}mm`,
                  justifyContent: "center",
                }
          }
        >
          {toPrint.map((i, idx) => (
            <LabelCard
              key={idx}
              item={i}
              size={activeSize}
              textSizes={textSizes}
              showLocation={showLocation}
              showDetails={showDetails}
              showBorder={showBorder}
              footer={settings?.label_footer}
              isThermal={isThermal}
            />
          ))}
        </div>
      </div>
    </>
  );
}

function LabelCard({
  item,
  size,
  textSizes,
  showLocation,
  showDetails,
  showBorder,
  footer,
  isThermal,
  preview,
}: {
  item: Item;
  size: LabelSize;
  textSizes: TextSizes;
  showLocation: boolean;
  showDetails: boolean;
  showBorder: boolean;
  footer?: string;
  isThermal: boolean;
  preview?: boolean;
}) {
  const scale = clamp(Math.min(size.widthMm / 70, size.heightMm / 37), 0.52, 1.75);
  const padMm = isThermal ? 1.5 : clamp(2.6 * scale, 1.2, 4.5);
  const qrMm = clamp(Math.min(size.heightMm - padMm * 2, size.widthMm * 0.34), 10, 42);
  const pxPerMm = 3.78;

  const details = !isThermal && showDetails && size.heightMm >= 22;
  const compact = size.heightMm < 22;

  return (
    <div
      className={cx(
        "box-border flex items-center overflow-hidden rounded-[8px] bg-white text-[#0f172a] print:rounded-none",
        preview
          ? "max-w-full border-[1.5px] border-dashed border-[#94a3b8]"
          : showBorder
            ? "border border-[#334155]"
            : "border-0",
      )}
      style={{
        width: preview ? `${Math.round(size.widthMm * pxPerMm)}px` : `${size.widthMm}mm`,
        height: preview ? undefined : `${size.heightMm}mm`,
        aspectRatio: preview ? `${size.widthMm} / ${size.heightMm}` : undefined,
        padding: preview ? `${Math.round(padMm * pxPerMm)}px` : `${padMm}mm`,
        gap: preview ? `${Math.round(padMm * pxPerMm)}px` : `${Math.max(1.5, padMm)}mm`,
        ...(preview ? {} : isThermal ? { breakAfter: "page" } : { breakInside: "avoid", pageBreakInside: "avoid" }),
      }}
    >
      <QR
        text={itemUrl(item.item_code)}
        size={Math.round(qrMm * 4)}
        className="shrink-0"
        style={{
          width: preview ? `${Math.round(qrMm * pxPerMm)}px` : `${qrMm}mm`,
          height: preview ? `${Math.round(qrMm * pxPerMm)}px` : `${qrMm}mm`,
        }}
      />
      <div className="min-w-0 flex-1 leading-tight">
        <div
          className="truncate font-mono font-extrabold text-[#0f172a]"
          style={{ fontSize: `${((isThermal ? 8 : 10.8 * scale) * (textSizes.code / 100)).toFixed(1)}pt` }}
        >
          {item.item_code}
        </div>
        <div
          className={cx("mt-0.5 font-semibold", compact ? "truncate" : details ? "line-clamp-2" : "line-clamp-3")}
          style={{ fontSize: `${((isThermal ? 6 : 7.8 * scale) * (textSizes.name / 100)).toFixed(1)}pt` }}
        >
          {item.item_name}
        </div>
        {details && (
          <div className="mt-0.5 truncate text-[#475569]" style={{ fontSize: `${(6.3 * scale * (textSizes.details / 100)).toFixed(1)}pt` }}>
            {[item.category_name || item.category_code, item.unit, item.mfr_part_no && `Mfr: ${item.mfr_part_no}`].filter(Boolean).join(" · ")}
          </div>
        )}
        {details && item.used_in && item.used_in !== "-" && (
          <div className="truncate text-[#475569]" style={{ fontSize: `${(6.3 * scale * (textSizes.details / 100)).toFixed(1)}pt` }}>
            BOM: {item.used_in}
          </div>
        )}
        {showLocation && item.lab_location && (
          <div className="mt-0.5 truncate text-[#475569]" style={{ fontSize: `${((isThermal ? 5.5 : 6.8 * scale) * (textSizes.location / 100)).toFixed(1)}pt` }}>
            Loc: <strong>{item.lab_location}</strong>
          </div>
        )}
        {footer && !compact && (
          <div className="mt-0.5 truncate text-[#64748b]" style={{ fontSize: `${((isThermal ? 5 : 5.8 * scale) * (textSizes.location / 100)).toFixed(1)}pt` }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
