import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { photoForm } from "../lib/image";
import { useAuth } from "../lib/auth";
import { useAction, useCoding, useItems, useSettings } from "../lib/hooks";
import { useGlobalSearch } from "../lib/search";
import { useRowDrag } from "../lib/dnd";
import type { Bom, Item } from "../lib/types";
import { cx, num } from "../lib/format";
import { Badge, Button, Card, Checkbox, Confirm, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { TxForm } from "./Transactions";

type SortKey = "sort_order" | "item_code" | "item_name" | "current_stock";

export function InventoryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { query: globalSearch, setQuery: setGlobalSearch } = useGlobalSearch();
  const [showRetired, setShowRetired] = useState(false);
  const { data: items, isLoading, error } = useItems(showRetired);
  const { data: coding } = useCoding();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "sort_order", dir: 1 });

  const status = params.get("status") || "";
  const cat = params.get("cat") || "";
  const bom = params.get("bom") || "";
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });

  const [editing, setEditing] = useState<Item | "new" | null>(params.get("new") ? "new" : null);
  const [photoCode, setPhotoCode] = useState<string | null>(null);
  const [entry, setEntry] = useState<{ type: "IN" | "OUT"; code: string } | null>(null);
  const [retiring, setRetiring] = useState<Item | null>(null);

  const retire = useAction(
    (item: Item) => api.post<Item>(`/items/${encodeURIComponent(item.item_code)}/${item.is_active ? "retire" : "restore"}`),
    {
      ok: (i) => (i.is_active ? `${i.item_code} restored.` : `${i.item_code} retired. Its code won't be reused.`),
      onDone: () => setRetiring(null),
    },
  );

  // Drag & drop and ▲/▼ send the codes of the rows shown, in their new order
  // (works with filters: hidden items keep their place).
  const reorder = useAction((codes: string[]) => api.put("/items/order", { codes }));
  const canReorder = can("manager") && sort.key === "sort_order" && sort.dir === 1;

  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  const resetFilters = () => {
    setParams({}, { replace: true });
    setGlobalSearch("");
    setSort({ key: "sort_order", dir: 1 });
  };

  const rows = useMemo(() => {
    const t = globalSearch.trim().toLowerCase();
    const list = (items ?? []).filter((x) => {
      if (cat && x.category_code !== cat) return false;
      if (status === "ALERTS") {
        if (x.stock_status !== "LOW STOCK" && x.stock_status !== "OUT OF STOCK") return false;
      } else if (status && x.stock_status !== status) {
        return false;
      }
      if (bom && !((x.bom_qtys?.[bom] ?? 0) > 0)) return false;
      if (t) {
        const hay = `${x.item_code} ${x.item_name} ${x.mfr_part_no} ${x.category_name} ${x.lab_location} ${x.remarks}`.toLowerCase();
        if (!hay.includes(t)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    });
  }, [items, globalSearch, status, cat, bom, sort]);
  const drag = useRowDrag(rows, (x) => x.item_code, (codes) => reorder.mutateAsync(codes), canReorder);

  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }));
  const SortTh = ({ k, children, right }: { k: SortKey; children: string; right?: boolean }) => (
    <Th className={right ? "text-right" : ""}>
      <button type="button" onClick={() => sortBy(k)} className="font-bold hover:text-[var(--text)]">
        {children}
        {sort.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </Th>
  );

  const activePhotoItem = photoCode ? (items ?? []).find((i) => i.item_code === photoCode) ?? null : null;

  return (
    <>
      <Card>
        {/* Old-app Toolbar */}
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Input
            placeholder="Search code, name, Mfr part, location…"
            value={globalSearch}
            onChange={(e) => setGlobalSearch(e.target.value)}
            className="sm:hidden"
          />
          <Select value={cat} onChange={(e) => setParam("cat", e.target.value)} className="w-auto min-w-[165px]">
            <option value="">All Categories ({coding?.categories.length ?? 0})</option>
            {coding?.categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} — {c.name}
              </option>
            ))}
          </Select>

          <Select value={status} onChange={(e) => setParam("status", e.target.value)} className="w-auto min-w-[165px]">
            <option value="">All Stock Status</option>
            <option value="ALERTS">Alerts (Low + Out)</option>
            <option value="IN STOCK">IN STOCK</option>
            <option value="LOW STOCK">LOW STOCK</option>
            <option value="OUT OF STOCK">OUT OF STOCK</option>
          </Select>

          <Select value={bom} onChange={(e) => setParam("bom", e.target.value)} className="w-auto min-w-[165px]" aria-label="Filter by BOM">
            <option value="">All BOM Usage</option>
            {boms.map((b) => (
              <option key={b.id} value={b.name}>
                Used in {b.name}
              </option>
            ))}
          </Select>

          <Button size="sm" variant="outline" onClick={resetFilters}>
            Reset Filters
          </Button>

          <div className="whitespace-nowrap">
            <Checkbox label="Show retired" checked={showRetired} onChange={setShowRetired} />
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="text-[12.5px] text-[var(--muted)]">
              Showing <strong className="text-[var(--text)]">{rows.length}</strong> of {items?.length ?? 0} items
            </span>
            {can("manager") && !canReorder && (
              <span className="text-[12px] text-[var(--muted)]" title="Drag and ▲/▼ only work in the normal list order">
                (Reset Filters to drag / use ▲▼)
              </span>
            )}

            {can("manager") && (
              <Button size="sm" variant="primary" onClick={() => setEditing("new")}>
                + Add New Item
              </Button>
            )}
          </div>
        </div>

        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !rows.length ? (
          <Empty title={items?.length ? "No items match your filters" : "No items yet"}>
            {!items?.length && can("manager") && "Click “+ Add New Item”, or import from Excel / the old app on Import / Export & DB."}
          </Empty>
        ) : (
          <Table className="max-h-[calc(100vh-220px)] overflow-auto">
            <thead>
              <tr>
                {canReorder && <Th className="no-print w-[30px] px-1" aria-label="Drag to reorder" />}
                <SortTh k="item_code">Item Code</SortTh>
                <Th>Photo</Th>
                <SortTh k="item_name">Item Name</SortTh>
                <Th>Category</Th>
                <Th>Mfr Part No.</Th>
                <Th>Unit</Th>
                <Th className="text-right">Open</Th>
                <Th className="text-right">IN</Th>
                <Th className="text-right">OUT</Th>
                <SortTh k="current_stock" right>Current</SortTh>
                <Th className="text-right">Min</Th>
                <Th>Status</Th>
                <Th>Location</Th>
                <Th>Used In (BOM Qtys)</Th>
                <Th className="no-print">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {drag.ordered.map((x, i) => {
                const { dragClass, ...dragRow } = drag.rowProps(x);
                const bomEntries = Object.entries(x.bom_qtys || {}).filter(([, q]) => q > 0);
                return (
                  <tr key={x.id} {...dragRow} className={cx("hover:bg-[#2563eb]/[0.04]", !x.is_active && "opacity-55", dragClass)}>
                    {canReorder && (
                      <Td className="no-print px-1">
                        <span {...drag.handleProps(x)} className="flex cursor-grab touch-none items-center justify-center rounded-[4px] py-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--primary)] active:cursor-grabbing">
                          <GripVertical size={16} />
                        </span>
                      </Td>
                    )}
                    <Td className="whitespace-nowrap font-mono font-bold">
                      <Link to={`/items/${encodeURIComponent(x.item_code)}`} className="font-bold text-[var(--text)] hover:text-[var(--primary)] hover:underline">
                        {x.item_code}
                      </Link>
                    </Td>
                    <Td>
                      {x.photo_url ? (
                        <img
                          src={x.photo_url}
                          alt={x.item_name}
                          loading="lazy"
                          title="Click to view / change photo"
                          onClick={() => setPhotoCode(x.item_code)}
                          className="block h-[38px] w-[38px] cursor-pointer rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] object-cover"
                        />
                      ) : can("manager") ? (
                        <button
                          type="button"
                          onClick={() => setPhotoCode(x.item_code)}
                          title="Add photo"
                          className="inline-flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-[6px] border border-dashed border-[var(--border)] bg-[var(--surface-2)] text-[11px] font-bold text-[var(--muted)] hover:border-[var(--primary)] hover:text-[var(--primary)]"
                        >
                          +Pic
                        </button>
                      ) : (
                        <span className="text-[var(--muted)]">-</span>
                      )}
                    </Td>
                    <Td>
                      <Link to={`/items/${encodeURIComponent(x.item_code)}`} className="font-medium text-[var(--text)] hover:text-[var(--primary)] hover:underline">
                        {x.item_name}
                      </Link>
                      {x.remarks && <div className="text-[11px] text-[var(--muted)]">Note: {x.remarks}</div>}
                    </Td>
                    <Td>{x.category_name}</Td>
                    <Td className="whitespace-nowrap font-mono">{x.mfr_part_no || "-"}</Td>
                    <Td>{x.unit}</Td>
                    <Td className="text-right">{num(x.opening_stock)}</Td>
                    <Td className="text-right">{num(x.total_in)}</Td>
                    <Td className="text-right">{num(x.total_out)}</Td>
                    <Td className="text-right font-bold">{num(x.current_stock)}</Td>
                    <Td className="text-right">{x.min_stock == null ? "-" : num(x.min_stock)}</Td>
                    <Td className="whitespace-nowrap">{x.is_active ? <StatusBadge status={x.stock_status} /> : <Badge>RETIRED</Badge>}</Td>
                    <Td>{x.lab_location || "-"}</Td>
                    <Td>
                      <span className="text-[var(--muted)]">{x.used_in || "-"}</span>
                      {bomEntries.length > 0 && (
                        <div className="font-mono text-[11px] text-[var(--muted)]">
                          {bomEntries.map(([bn, bq]) => `${bn}:${num(bq)}`).join(" · ")}
                        </div>
                      )}
                    </Td>
                    <Td className="no-print whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        {canReorder && (
                          <div className="mr-1 flex flex-col">
                            <button
                              type="button"
                              title="Move up"
                              aria-label={`Move ${x.item_code} up`}
                              disabled={i === 0 || drag.busy}
                              onClick={() => drag.step(x.item_code, -1)}
                              className="rounded-[4px] px-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--primary)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--muted)]"
                            >
                              <ChevronUp size={15} />
                            </button>
                            <button
                              type="button"
                              title="Move down"
                              aria-label={`Move ${x.item_code} down`}
                              disabled={i === drag.ordered.length - 1 || drag.busy}
                              onClick={() => drag.step(x.item_code, 1)}
                              className="rounded-[4px] px-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--primary)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--muted)]"
                            >
                              <ChevronDown size={15} />
                            </button>
                          </div>
                        )}
                        {x.is_active && can("operator") && (
                          <>
                            <Button size="sm" variant="emerald" onClick={() => setEntry({ type: "IN", code: x.item_code })} title="Stock IN">
                              +IN
                            </Button>
                            <Button size="sm" variant="rose" onClick={() => setEntry({ type: "OUT", code: x.item_code })} title="Stock OUT">
                              -OUT
                            </Button>
                          </>
                        )}
                        {can("manager") && (
                          <Button size="sm" variant="outline" onClick={() => setEditing(x)} title="Edit Item">
                            Edit
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/labels?codes=${encodeURIComponent(x.item_code)}`)}
                          title="Print Bin Label"
                        >
                          Label
                        </Button>
                        {can("manager") && !x.is_active && (
                          <Button size="sm" variant="outline" onClick={() => setRetiring(x)}>
                            Restore
                          </Button>
                        )}
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {activePhotoItem && <PhotoLightboxModal item={activePhotoItem} onClose={() => setPhotoCode(null)} />}

      {editing && (
        <ItemForm
          item={editing === "new" ? null : editing}
          onClose={() => {
            setEditing(null);
            if (params.get("new")) setParam("new", "");
          }}
          onRetire={(it) => {
            setEditing(null);
            setRetiring(it);
          }}
          onSaved={(it) => editing === "new" && navigate(`/items/${encodeURIComponent(it.item_code)}`)}
        />
      )}

      {entry && <TxForm open initialType={entry.type} initialItem={entry.code} onClose={() => setEntry(null)} />}

      <Confirm
        open={!!retiring}
        danger={retiring?.is_active}
        title={retiring?.is_active ? `Retire ${retiring?.item_code}?` : `Restore ${retiring?.item_code}?`}
        confirmLabel={retiring?.is_active ? "Retire Item" : "Restore Item"}
        loading={retire.isPending}
        onClose={() => setRetiring(null)}
        onConfirm={() => retiring && retire.mutate(retiring)}
        body={
          retiring?.is_active
            ? "Its code will never be reused (per Coding Rules), and its history stays intact. You can restore it later via Show retired."
            : "This item will reappear in active inventory lists and pickers."
        }
      />
    </>
  );
}

/** Lightbox + upload / Ctrl+V paste / remove photo modal matching the old app's openPhotoModal. */
export function PhotoLightboxModal({ item, onClose }: { item: Item; onClose: () => void }) {
  const { can } = useAuth();
  const isManager = can("manager");
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = useAction(async (file: File) => api.upload<Item>(`/items/${encodeURIComponent(item.item_code)}/photo`, await photoForm(file)), {
    ok: `Photo saved for ${item.item_code}`,
  });
  const remove = useAction(() => api.del<Item>(`/items/${encodeURIComponent(item.item_code)}/photo`), {
    ok: `Photo removed from ${item.item_code}`,
  });
  const uploadRef = useRef(upload.mutate);
  uploadRef.current = upload.mutate;

  useEffect(() => {
    if (!isManager) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.items ?? []).find((ci) => ci.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      e.preventDefault();
      uploadRef.current(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isManager]);

  return (
    <Modal open onClose={onClose} title={`Item Photo — ${item.item_code}`}>
      <div className="flex flex-col gap-3">
        <div>
          <div className="text-[15px] font-bold">{item.item_name}</div>
          <div className="text-[12px] text-[var(--muted)]">
            Mfr: {item.mfr_part_no || "-"} · Location: {item.lab_location || "-"} · Stock: <strong>{num(item.current_stock)} {item.unit}</strong>
          </div>
        </div>

        {item.photo_url ? (
          <img
            src={item.photo_url}
            alt={item.item_name}
            className="mx-auto block max-h-[55vh] max-w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] object-contain"
          />
        ) : (
          <div className="rounded-[10px] border-[1.5px] border-dashed border-[var(--border)] bg-[var(--surface-2)] px-4 py-9 text-center text-[13px] text-[var(--muted)]">
            No photo uploaded yet.
            {isManager && (
              <>
                <br />
                Click <strong>&quot;Choose Photo&quot;</strong> below or press <strong>Ctrl+V</strong> to paste a screenshot.
              </>
            )}
          </div>
        )}

        {isManager && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload.mutate(f);
                e.target.value = "";
              }}
            />
            <Button variant="primary" loading={upload.isPending} onClick={() => fileRef.current?.click()}>
              {item.photo_url ? "Change Photo" : "Choose Photo"}
            </Button>
            <span className="text-[12px] text-[var(--muted)]">
              Tip: Paste any copied image with <strong>Ctrl+V</strong>
            </span>
            {item.photo_url && (
              <Button variant="rose" className="ml-auto" loading={remove.isPending} onClick={() => remove.mutate(undefined)}>
                Remove Photo
              </Button>
            )}
          </div>
        )}
        <ErrorBox error={upload.error || remove.error} />
      </div>
    </Modal>
  );
}

/**
 * Add / edit an item. Picking a code prefix fills in the next free number
 * (codes are never reused, even after an item is retired).
 */
export function ItemForm({
  item,
  onClose,
  onSaved,
  onRetire,
}: {
  item: Item | null;
  onClose: () => void;
  onSaved?: (i: Item) => void;
  onRetire?: (i: Item) => void;
}) {
  const { data: coding } = useCoding();
  const { data: settings } = useSettings();
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });
  const [prefix, setPrefix] = useState("");
  const [created, setCreated] = useState<Item | null>(null);
  const current = item ?? created;

  const [f, setF] = useState(() => ({
    item_code: item?.item_code ?? "",
    item_name: item?.item_name ?? "",
    mfr_part_no: item?.mfr_part_no ?? "",
    unit: item?.unit ?? "PCS",
    opening_stock: item ? String(item.opening_stock) : "0",
    min_stock: item?.min_stock === null || item?.min_stock === undefined ? "" : String(item.min_stock),
    lab_location: item?.lab_location ?? "",
    unit_price: item ? String(item.unit_price) : "0",
    remarks: item?.remarks ?? "",
  }));
  const [bomQtys, setBomQtys] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(item?.bom_qtys ?? {}).map(([k, v]) => [k, String(v)])),
  );
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  const [photo, setPhoto] = useState<File | null>(null);
  const [clearExistingPhoto, setClearExistingPhoto] = useState(false);
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      e.preventDefault();
      setClearExistingPhoto(false);
      setPhoto(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  useEffect(() => {
    const p = coding?.prefixes.find((x) => x.prefix === prefix);
    if (p && !current) setF((x) => ({ ...x, item_code: p.next_code }));
  }, [prefix, coding, current]);

  const save = useAction(
    async () => {
      const body = {
        ...f,
        min_stock: f.min_stock === "" ? null : f.min_stock,
        bom_qtys: Object.fromEntries(Object.entries(bomQtys).map(([k, v]) => [k, v === "" ? 0 : v])),
      };
      let saved: Item;
      if (current) {
        const { item_code: _c, ...rest } = body;
        void _c;
        saved = await api.put<Item>(`/items/${encodeURIComponent(current.item_code)}`, rest);
      } else {
        saved = await api.post<Item>("/items", body);
        setCreated(saved);
      }
      if (clearExistingPhoto && current) {
        saved = await api.del<Item>(`/items/${encodeURIComponent(saved.item_code)}/photo`);
      } else if (photo) {
        saved = await api.upload<Item>(`/items/${encodeURIComponent(saved.item_code)}/photo`, await photoForm(photo));
      }
      return saved;
    },
    { ok: (i) => `${i.item_code} saved.`, onDone: (i) => (onClose(), onSaved?.(i)) },
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(undefined);
  };

  const shownPhotoUrl = preview ?? (clearExistingPhoto ? null : current?.photo_url || null);

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={current ? `Edit Item — ${current.item_code}` : "Add New Lab Item"}
      footer={
        <>
          {current && current.is_active && onRetire && (
            <Button variant="rose" className="mr-auto" onClick={() => onRetire(current)}>
              Retire Item
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="itemform" variant="primary" loading={save.isPending}>
            {current ? "Save Changes" : "Create Item"}
          </Button>
        </>
      }
    >
      <form id="itemform" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!current && (
          <Field label="Select Prefix (auto-picks Next Code)">
            <Select value={prefix} onChange={(e) => setPrefix(e.target.value)}>
              <option value="">Choose prefix…</option>
              {coding?.prefixes.map((p) => (
                <option key={p.prefix} value={p.prefix}>
                  {p.prefix} — {p.description} (Next: {p.next_code})
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field
          label="Item Code *"
          hint={current ? "Codes can't be changed (printed on labels)" : "e.g. CON-SMA-001. Never reused."}
        >
          <Input
            value={f.item_code}
            onChange={(e) => set("item_code")(e.target.value.toUpperCase())}
            disabled={!!current}
            required
            className="font-mono"
          />
        </Field>
        <Field label="Item Name *" className="sm:col-span-2">
          <Input value={f.item_name} onChange={(e) => set("item_name")(e.target.value)} required autoFocus={!!current} />
        </Field>
        <Field label="Mfr Part No.">
          <Input value={f.mfr_part_no} onChange={(e) => set("mfr_part_no")(e.target.value)} />
        </Field>
        <Field label="Unit">
          <Input list="units" value={f.unit} onChange={(e) => set("unit")(e.target.value.toUpperCase())} />
          <datalist id="units">{settings?.units.map((u) => <option key={u} value={u} />)}</datalist>
        </Field>
        <Field label="Opening Stock">
          <Input type="number" step="any" inputMode="decimal" value={f.opening_stock} onChange={(e) => set("opening_stock")(e.target.value)} />
        </Field>
        <Field label="Minimum Stock (Alert threshold)">
          <Input
            type="number"
            step="any"
            min="0"
            inputMode="decimal"
            placeholder="Blank = no min alert"
            value={f.min_stock}
            onChange={(e) => set("min_stock")(e.target.value)}
          />
        </Field>
        <Field label="Lab Location (Bin / Rack)">
          <Input value={f.lab_location} onChange={(e) => set("lab_location")(e.target.value)} placeholder="e.g. Rack-A2 / Drawer-4" />
        </Field>
        <Field label={`Unit Price (${settings?.currency_symbol || "₹"})`}>
          <Input type="number" step="any" min="0" inputMode="decimal" value={f.unit_price} onChange={(e) => set("unit_price")(e.target.value)} />
        </Field>

        {boms.length > 0 && (
          <div className="rounded-[8px] bg-[var(--surface-2)] p-2.5 sm:col-span-2">
            <div className="mb-1.5 text-[12px] font-semibold text-[var(--muted)]">BOM Qty per 1 Unit (0 if not used)</div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {boms.map((b) => (
                <Field key={b.id} label={`Qty per ${b.name}`}>
                  <Input
                    type="number"
                    step="any"
                    min="0"
                    inputMode="decimal"
                    value={bomQtys[b.name] ?? "0"}
                    onChange={(e) => setBomQtys((x) => ({ ...x, [b.name]: e.target.value }))}
                  />
                </Field>
              ))}
            </div>
          </div>
        )}

        <Field label="Remarks" className="sm:col-span-2">
          <Input value={f.remarks} onChange={(e) => set("remarks")(e.target.value)} />
        </Field>

        <div className="sm:col-span-2">
          <div className="mb-1 text-[12px] font-semibold text-[var(--muted)]">Item Photo (Optional — File or Ctrl+V paste)</div>
          <div className="flex items-center gap-3.5 rounded-[8px] border border-dashed border-[var(--border)] bg-[var(--surface-2)] p-2.5">
            <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-[var(--border)] bg-[var(--surface)] text-center text-[11px] text-[var(--muted)]">
              {shownPhotoUrl ? <img src={shownPhotoUrl} alt="Preview" className="h-full w-full object-cover" /> : "No Photo"}
            </div>
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-[9px] py-[4px] text-[11.5px] font-semibold text-[var(--text)] hover:brightness-95">
                  Choose Photo
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => {
                      setClearExistingPhoto(false);
                      setPhoto(e.target.files?.[0] ?? null);
                    }}
                  />
                </label>
                {shownPhotoUrl && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-[var(--rose)]"
                    onClick={() => {
                      setPhoto(null);
                      if (current?.photo_url) setClearExistingPhoto(true);
                    }}
                  >
                    Remove Photo
                  </Button>
                )}
              </div>
              <span className="text-[11.5px] text-[var(--muted)]">JPG, PNG, WEBP supported. Press Ctrl+V to paste a copied image.</span>
            </div>
          </div>
        </div>

        <div className="sm:col-span-2">
          <ErrorBox error={save.error} />
        </div>
      </form>
    </Modal>
  );
}
