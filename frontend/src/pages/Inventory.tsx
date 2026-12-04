import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Archive, Camera, Download, ImageOff, Minus, Pencil, Plus, Tag, X } from "lucide-react";
import { api, download } from "../lib/api";
import { photoForm } from "../lib/image";
import { useAuth } from "../lib/auth";
import { useAction, useCoding, useItems, useSettings } from "../lib/hooks";
import type { Bom, Item } from "../lib/types";
import { cx, money, num } from "../lib/format";
import { Badge, Button, Card, Checkbox, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Table, Td, Textarea, Th } from "../components/ui";
import { TxForm } from "./Transactions";

type SortKey = "sort_order" | "item_code" | "item_name" | "current_stock" | "stock_value" | "shortage";

export function InventoryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [showRetired, setShowRetired] = useState(false);
  const { data: items, isLoading, error } = useItems(showRetired);
  const { data: coding } = useCoding();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "sort_order", dir: 1 });
  const status = params.get("status") || "";
  const cat = params.get("cat") || "";
  const bom = params.get("bom") || "";
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });
  const [editing, setEditing] = useState<Item | "new" | null>(params.get("new") ? "new" : null);
  const [entry, setEntry] = useState<{ type: "IN" | "OUT"; code: string } | null>(null);
  const [retiring, setRetiring] = useState<Item | null>(null);
  const retire = useAction((code: string) => api.post<Item>(`/items/${encodeURIComponent(code)}/retire`), {
    ok: (i) => `${i.item_code} retired. Its code won't be reused.`,
    onDone: () => setRetiring(null),
  });

  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  const rows = useMemo(() => {
    const t = search.trim().toLowerCase();
    const list = (items ?? []).filter(
      (i) =>
        (!status || i.stock_status === status) &&
        (!cat || i.category_code === cat) &&
        (!bom || (i.bom_qtys[bom] ?? 0) > 0) &&
        (!t || [i.item_code, i.item_name, i.mfr_part_no, i.lab_location, i.remarks].some((f) => f?.toLowerCase().includes(t))),
    );
    return [...list].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * sort.dir;
    });
  }, [items, search, status, cat, bom, sort]);

  const totalValue = rows.reduce((s, i) => s + i.stock_value, 0);
  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : 1 }));
  const SortTh = ({ k, children, right }: { k: SortKey; children: string; right?: boolean }) => (
    <Th className={right ? "text-right" : ""}>
      <button onClick={() => sortBy(k)} className="uppercase hover:text-slate-800 dark:hover:text-slate-200">
        {children}
        {sort.key === k ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </Th>
  );

  return (
    <>
      <PageHeader
        title="Inventory"
        subtitle={items ? `${rows.length} of ${items.length} items · ${money(totalValue)} in stock` : undefined}
        actions={
          <>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/csv/inventory")}>CSV</Button>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/xlsx")}>Excel</Button>
            {can("manager") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing("new")}>Add item</Button>}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <Input placeholder="Search code, name, part no., location…" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-[14rem] flex-1" />
          <Select value={cat} onChange={(e) => setParam("cat", e.target.value)} className="w-auto">
            <option value="">All categories</option>
            {coding?.categories.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
          </Select>
          <Select value={status} onChange={(e) => setParam("status", e.target.value)} className="w-auto">
            <option value="">Any status</option>
            <option>IN STOCK</option>
            <option>LOW STOCK</option>
            <option>OUT OF STOCK</option>
          </Select>
          {boms.length > 0 && (
            <Select value={bom} onChange={(e) => setParam("bom", e.target.value)} className="w-auto" aria-label="Filter by BOM">
              <option value="">Any BOM</option>
              {boms.map((b) => <option key={b.id} value={b.name}>Used in {b.name}</option>)}
            </Select>
          )}
          <Checkbox label="Show retired" checked={showRetired} onChange={setShowRetired} />
        </div>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <div className="p-4"><ErrorBox error={error} /></div>
        ) : !rows.length ? (
          <Empty title={items?.length ? "No items match your filters" : "No items yet"}>{!items?.length && can("manager") && "Click “Add item”, or import from Excel / the old app on the Import page."}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th />
                <SortTh k="item_code">Code</SortTh>
                <SortTh k="item_name">Name</SortTh>
                <Th>Location</Th>
                <SortTh k="current_stock" right>Stock</SortTh>
                <Th className="text-right">Min</Th>
                <Th>Status</Th>
                <Th className="text-right">Price</Th>
                <SortTh k="stock_value" right>Value</SortTh>
                <Th>Used in</Th>
                <SortTh k="shortage" right>Short</SortTh>
                <Th className="no-print" />
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} onClick={() => navigate(`/items/${encodeURIComponent(i.item_code)}`)} className={cx("cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40", !i.is_active && "opacity-50")}>
                  <Td className="w-12">
                    {i.photo_url ? <img src={i.photo_url} alt="" loading="lazy" className="h-9 w-9 rounded object-cover" /> : <div className="flex h-9 w-9 items-center justify-center rounded bg-slate-100 dark:bg-slate-800"><ImageOff className="h-4 w-4 text-slate-300" /></div>}
                  </Td>
                  <Td className="whitespace-nowrap font-mono text-xs text-brand-600">{i.item_code}</Td>
                  <Td>
                    <div className="max-w-[18rem] truncate font-medium">{i.item_name}</div>
                    <div className="text-xs text-slate-500">{[i.category_name, i.mfr_part_no].filter(Boolean).join(" · ")}</div>
                  </Td>
                  <Td className="max-w-[8rem] truncate">{i.lab_location}</Td>
                  <Td className="text-right font-semibold">{num(i.current_stock)} <span className="text-xs font-normal text-slate-500">{i.unit}</span></Td>
                  <Td className="text-right text-slate-500">{num(i.min_stock)}</Td>
                  <Td>{i.is_active ? <StatusBadge status={i.stock_status} /> : <Badge>RETIRED</Badge>}</Td>
                  <Td className="text-right">{money(i.unit_price)}</Td>
                  <Td className="text-right">{money(i.stock_value)}</Td>
                  <Td className="max-w-[10rem] truncate text-xs">{i.used_in}</Td>
                  <Td className="text-right">{i.shortage > 0 ? <span className="font-semibold text-red-600">{num(i.shortage)}</span> : "—"}</Td>
                  <Td className="no-print whitespace-nowrap text-right">
                    {/* Row shortcuts, like the original app. stopPropagation keeps the row click (open item) from firing. */}
                    <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                      {i.is_active && can("operator") && (
                        <>
                          <RowBtn label="Stock IN" onClick={() => setEntry({ type: "IN", code: i.item_code })}><Plus className="h-4 w-4 text-emerald-600" /></RowBtn>
                          <RowBtn label="Stock OUT" onClick={() => setEntry({ type: "OUT", code: i.item_code })}><Minus className="h-4 w-4 text-red-600" /></RowBtn>
                        </>
                      )}
                      {can("manager") && <RowBtn label="Edit" onClick={() => setEditing(i)}><Pencil className="h-4 w-4" /></RowBtn>}
                      <Link to={`/labels?codes=${encodeURIComponent(i.item_code)}`} title="Print label" aria-label="Print label" className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"><Tag className="h-4 w-4" /></Link>
                      {i.is_active && can("manager") && <RowBtn label="Retire" onClick={() => setRetiring(i)}><Archive className="h-4 w-4" /></RowBtn>}
                    </div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {editing && (
        <ItemForm
          item={editing === "new" ? null : editing}
          onClose={() => {
            setEditing(null);
            if (params.get("new")) setParam("new", "");
          }}
          onSaved={(it) => editing === "new" && navigate(`/items/${encodeURIComponent(it.item_code)}`)}
        />
      )}
      {entry && <TxForm open initialType={entry.type} initialItem={entry.code} onClose={() => setEntry(null)} />}
      <Confirm
        open={!!retiring}
        danger
        title={`Retire ${retiring?.item_code}?`}
        confirmLabel="Retire item"
        loading={retire.isPending}
        onClose={() => setRetiring(null)}
        onConfirm={() => retiring && retire.mutate(retiring.item_code)}
        body="It disappears from lists and pickers, but its history stays and the code is never handed out again. You can restore it later from “Show retired”."
      />
    </>
  );
}

function RowBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800">
      {children}
    </button>
  );
}

/**
 * Add / edit an item. For new items, picking a code prefix fills in the next
 * free number (codes are never reused, even after an item is retired).
 */
export function ItemForm({ item, onClose, onSaved }: { item: Item | null; onClose: () => void; onSaved?: (i: Item) => void }) {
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
  const [bomQtys, setBomQtys] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(item?.bom_qtys ?? {}).map(([k, v]) => [k, String(v)])));
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  // Photo picked in the form (file, phone camera or Ctrl+V). It is uploaded right after the item is
  // saved, because a brand-new item has no code on the server until then.
  const [photo, setPhoto] = useState<File | null>(null);
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  useEffect(() => {
    // Ctrl+V while this form is open: a copied image or screenshot becomes the photo (like the old app).
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"))?.getAsFile();
      if (!file) return; // plain text paste goes into the field as normal
      e.preventDefault();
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
      if (photo) {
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

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={current ? `Edit ${current.item_code}` : "Add item"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="itemform" variant="primary" loading={save.isPending}>{current ? "Save changes" : "Add item"}</Button>
        </>
      }
    >
      <form id="itemform" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!current && (
          <Field label="Code prefix" hint="Picks the next free code automatically">
            <Select value={prefix} onChange={(e) => setPrefix(e.target.value)}>
              <option value="">Choose…</option>
              {coding?.prefixes.map((p) => <option key={p.prefix} value={p.prefix}>{p.prefix} · {p.description}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Item code" hint={current ? "Codes can't be changed (they're printed on labels)" : "e.g. CON-SMA-001. Never reused."}>
          <Input value={f.item_code} onChange={(e) => set("item_code")(e.target.value.toUpperCase())} disabled={!!current} required className="font-mono" />
        </Field>
        <Field label="Item name" className="sm:col-span-2">
          <Input value={f.item_name} onChange={(e) => set("item_name")(e.target.value)} required autoFocus={!!current} />
        </Field>
        <Field label="Manufacturer part no.">
          <Input value={f.mfr_part_no} onChange={(e) => set("mfr_part_no")(e.target.value)} />
        </Field>
        <Field label="Unit">
          <Input list="units" value={f.unit} onChange={(e) => set("unit")(e.target.value.toUpperCase())} />
          <datalist id="units">{settings?.units.map((u) => <option key={u} value={u} />)}</datalist>
        </Field>
        <Field label="Opening stock" hint="Stock before the first IN/OUT entry">
          <Input type="number" step="any" inputMode="decimal" value={f.opening_stock} onChange={(e) => set("opening_stock")(e.target.value)} />
        </Field>
        <Field label="Minimum stock" hint="Alert when stock falls to this. Empty = no alert.">
          <Input type="number" step="any" min="0" inputMode="decimal" value={f.min_stock} onChange={(e) => set("min_stock")(e.target.value)} />
        </Field>
        <Field label="Lab location">
          <Input value={f.lab_location} onChange={(e) => set("lab_location")(e.target.value)} placeholder="Rack / bin" />
        </Field>
        <Field label="Unit price">
          <Input type="number" step="any" min="0" inputMode="decimal" value={f.unit_price} onChange={(e) => set("unit_price")(e.target.value)} />
        </Field>
        <Field label="Remarks" className="sm:col-span-2">
          <Textarea value={f.remarks} onChange={(e) => set("remarks")(e.target.value)} rows={2} />
        </Field>
        <div className="sm:col-span-2">
          <div className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-400">Photo</div>
          <div className="flex items-center gap-3">
            {preview || current?.photo_url ? (
              <img src={preview ?? current?.photo_url ?? ""} alt="" className="h-16 w-16 rounded-lg border border-slate-200 object-cover dark:border-slate-700" />
            ) : (
              <div className="grid h-16 w-16 place-items-center rounded-lg border border-dashed border-slate-300 text-slate-400 dark:border-slate-700"><ImageOff className="h-5 w-5" /></div>
            )}
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
              <Camera className="h-4 w-4" /> {preview || current?.photo_url ? "Change" : "Choose or take photo"}
              {/* accept="image/*" without capture: phones offer both camera and gallery */}
              <input type="file" accept="image/*" className="sr-only" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
            </label>
            {photo && <Button size="sm" variant="ghost" icon={<X className="h-4 w-4" />} onClick={() => setPhoto(null)}>Clear</Button>}
            <span className="hidden text-xs text-slate-500 sm:inline">or press Ctrl+V to paste a copied image</span>
          </div>
        </div>
        {boms.length > 0 && (
          <div className="sm:col-span-2">
            <div className="mb-1 text-xs font-medium text-slate-600 dark:text-slate-400">Quantity per unit in each BOM (0 or empty = not used)</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {boms.map((b) => (
                <Field key={b.id} label={b.name}>
                  <Input type="number" step="any" min="0" inputMode="decimal" value={bomQtys[b.name] ?? ""} onChange={(e) => setBomQtys((x) => ({ ...x, [b.name]: e.target.value }))} />
                </Field>
              ))}
            </div>
          </div>
        )}
        <div className="sm:col-span-2"><ErrorBox error={save.error} /></div>
      </form>
    </Modal>
  );
}
