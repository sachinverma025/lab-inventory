import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, GripVertical, Printer } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useItems, useSettings } from "../lib/hooks";
import { useRowDrag } from "../lib/dnd";
import type { Bom, BomDetail, BomLine, BuildLog, BuildResult, Item } from "../lib/types";

const NO_LINES: BomLine[] = [];
import { cx, dateTime, money, num } from "../lib/format";
import { Badge, Button, Card, Checkbox, Confirm, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { ItemPicker } from "../components/ItemPicker";
import { PhotoLightboxModal } from "./Inventory";

const useBoms = () => useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });

export function BomsPage() {
  const [params, setParams] = useSearchParams();
  const { data: boms, isLoading, error } = useBoms();
  const requestedName = params.get("bom") || "";
  const activeBom = useMemo(() => {
    if (!boms?.length) return null;
    return boms.find((b) => b.name === requestedName) ?? boms[0];
  }, [boms, requestedName]);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;

  return (
    <BomWorkspace
      boms={boms ?? []}
      activeBomId={activeBom?.id ?? null}
      onSelectBom={(b) => setParams({ bom: b.name }, { replace: true })}
    />
  );
}

export function BomPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { data: boms, isLoading, error } = useBoms();
  const numId = Number(id);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;

  return (
    <BomWorkspace
      boms={boms ?? []}
      activeBomId={Number.isFinite(numId) ? numId : (boms?.[0]?.id ?? null)}
      onSelectBom={(b) => navigate(`/boms/${b.id}`)}
    />
  );
}

function BomWorkspace({
  boms,
  activeBomId,
  onSelectBom,
}: {
  boms: Bom[];
  activeBomId: number | null;
  onSelectBom: (b: Bom) => void;
}) {
  const { can } = useAuth();
  const { data: settings } = useSettings();
  const { data: allItems = [] } = useItems();
  const [creating, setCreating] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const [building, setBuilding] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [photoItem, setPhotoItem] = useState<Item | null>(null);
  const [planDraft, setPlanDraft] = useState<string>("");
  const [lineEdits, setLineEdits] = useState<Record<string, string>>({});

  const {
    data: bom,
    isLoading: bomLoading,
    error: bomError,
  } = useQuery({
    queryKey: ["bom", activeBomId],
    queryFn: () => api.get<BomDetail>(`/boms/${activeBomId}`),
    enabled: activeBomId !== null,
  });

  useEffect(() => {
    if (bom) setPlanDraft(String(bom.planned_qty));
  }, [bom]);

  const updatePlan = useAction(
    () => api.put(`/boms/${activeBomId}`, { planned_qty: Math.max(0, Number(planDraft) || 0) }),
    { ok: () => `Saved ${bom?.name ?? "BOM"} plan` },
  );

  const setLineQty = useAction(
    (v: { item_code: string; qty: number | string }) => api.put<BomDetail>(`/boms/${activeBomId}/items`, { item_code: v.item_code, qty_per_unit: v.qty }),
    { ok: () => `Updated ${bom?.name ?? "BOM"} item` },
  );

  // Drag & drop / ▲▼ inside this BOM: send its item codes in the new order.
  const reorderLines = useAction((codes: string[]) => api.put<BomDetail>(`/boms/${activeBomId}/order`, { codes }));
  const lineDrag = useRowDrag(bom?.items ?? NO_LINES, (b) => b.item_code, (codes) => reorderLines.mutateAsync(codes), can("manager"));

  const removeBom = useAction(() => api.del(`/boms/${activeBomId}`), {
    ok: `Deleted BOM ${bom?.name ?? ""}`,
    onDone: () => setConfirmDelete(false),
  });

  const move = useAction((ids: number[]) => api.put("/boms/order", { ids }));
  const moveBy = (idx: number, d: -1 | 1) => {
    const ids = boms.map((b) => b.id);
    [ids[idx], ids[idx + d]] = [ids[idx + d], ids[idx]];
    move.mutate(ids);
  };

  if (!boms.length) {
    return (
      <>
        <Card title="No BOMs Yet" actions={can("manager") && <Button variant="primary" onClick={() => setCreating(true)}>+ New BOM / Product</Button>}>
          <p className="text-[13px] text-[var(--muted)]">Create your first CRPA / product BOM to get started.</p>
        </Card>
        {creating && <NewBom boms={[]} onClose={() => setCreating(false)} onCreated={(b) => onSelectBom(b)} />}
      </>
    );
  }

  return (
    <>
      {/* Old-app BOM Tab Bar */}
      <div className="no-print mb-3.5 flex flex-wrap items-center gap-1.5">
        {boms.map((b, idx) => {
          const active = b.id === activeBomId;
          return (
            <div key={b.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => onSelectBom(b)}
                className={cx(
                  "cursor-pointer rounded-[8px] border px-[14px] py-[7px] text-[13px] font-semibold transition-colors",
                  active
                    ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                    : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-2)]",
                )}
              >
                BOM — {b.name} ({b.total_bom_items})
              </button>
              {active && can("manager") && boms.length > 1 && (
                <div className="ml-0.5 flex flex-col">
                  <button
                    type="button"
                    disabled={idx === 0 || move.isPending}
                    onClick={() => moveBy(idx, -1)}
                    title="Move BOM left"
                    className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-20"
                  >
                    <ArrowUp className="h-3 w-3 -rotate-90" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === boms.length - 1 || move.isPending}
                    onClick={() => moveBy(idx, 1)}
                    title="Move BOM right"
                    className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--text)] disabled:opacity-20"
                  >
                    <ArrowDown className="h-3 w-3 -rotate-90" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {can("manager") && (
          <Button size="sm" variant="primary" className="ml-auto" onClick={() => setCreating(true)}>
            + New BOM / Product
          </Button>
        )}
      </div>

      {bomLoading ? (
        <Spinner />
      ) : bomError || !bom ? (
        <ErrorBox error={bomError} />
      ) : (
        <>
          {/* 5-card KPI Grid */}
          <div className="no-print mb-[18px] grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow)]">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">
                Planned Qty ({bom.name})
              </div>
              <div className="mt-1.5 flex flex-col items-start gap-2">
                {can("manager") ? (
                  <>
                    <input
                      type="number"
                      min={0}
                      value={planDraft}
                      onChange={(e) => setPlanDraft(e.target.value)}
                      className="w-[90px] rounded-[7px] border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[16px] font-bold text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                    />
                    <Button size="sm" variant="primary" loading={updatePlan.isPending} onClick={() => updatePlan.mutate(undefined)}>
                      Update Plan
                    </Button>
                  </>
                ) : (
                  <div className="text-[24px] font-extrabold">{num(bom.planned_qty)}</div>
                )}
              </div>
            </div>

            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow)]">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Total BOM Items</div>
              <div className="mt-1 text-[24px] font-extrabold tabular-nums">{bom.total_bom_items}</div>
              <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">Unit cost: {money(bom.unit_cost)}</div>
            </div>

            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow)]">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Max Buildable (from stock)</div>
              <div
                className="mt-1 text-[24px] font-extrabold tabular-nums"
                style={{ color: bom.max_buildable > 0 ? "var(--emerald)" : "var(--amber)" }}
              >
                {num(bom.max_buildable)}
              </div>
            </div>

            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow)]">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Status</div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <StatusBadge status={bom.status} />
                <span className="text-[12px] text-[var(--muted)]">
                  {bom.items_short === 0 && bom.items_blocking > 0 ? `(${bom.items_blocking} not enough)` : `(${bom.items_short} short)`}
                </span>
              </div>
            </div>

            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 shadow-[var(--shadow)]">
              <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">1-Click Production</div>
              <div className="mt-1.5 flex">
                {can("operator") && (
                  <Button
                    variant="primary"
                    className="w-full"
                    disabled={!bom.items.length || bom.retired_items.length > 0}
                    title={bom.retired_items.length ? "Fix the retired items listed below first" : undefined}
                    onClick={() => setBuilding(true)}
                  >
                    Build &amp; Deduct {bom.name}
                  </Button>
                )}
              </div>
            </div>
          </div>

          {bom.retired_items.length > 0 && (
            <div className="no-print mb-4 rounded-lg border border-[var(--rose)]/30 bg-[var(--rose-soft)] px-3.5 py-3 text-[13px] text-[var(--rose-text)]">
              <div className="font-semibold">
                {bom.name} can't be built: {bom.retired_items.length} item(s) in this BOM are retired.
              </div>
              <div className="mt-0.5 text-[12.5px]">
                Restore the item (Inventory → Show retired), or remove it from this BOM if it's no longer used.
              </div>
              <ul className="mt-2 space-y-1.5">
                {bom.retired_items.map((r) => (
                  <li key={r.item_code} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold">{r.item_code}</span>
                    <span>{r.item_name}</span>
                    <span className="text-[12px]">({num(r.qty_per_unit)} per unit)</span>
                    {can("manager") && (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={setLineQty.isPending && setLineQty.variables?.item_code === r.item_code}
                        onClick={() => setLineQty.mutate({ item_code: r.item_code, qty: 0 })}
                      >
                        Remove from BOM
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Print-only Header */}
          <div className="print-only mb-3 border-b-2 border-[#0f172a] pb-2">
            <div className="flex items-end justify-between">
              <div>
                <h2 className="m-0 text-[18px] font-bold">
                  {settings?.lab_name || "Electronics Lab"} — {bom.name} Bill of Materials
                </h2>
                {bom.description && <div className="text-[12px] text-[#475569]">{bom.description}</div>}
              </div>
              <div className="text-right text-[11.5px] text-[#334155]">
                <div>
                  Total Items: <strong>{bom.total_bom_items}</strong> · Planned Qty: <strong>{num(bom.planned_qty)}</strong> · Max Buildable:{" "}
                  <strong>{num(bom.max_buildable)}</strong>
                </div>
                <div>Printed: {new Date().toLocaleDateString("en-IN")}</div>
              </div>
            </div>
          </div>

          {/* BOM Materials Table Card */}
          <Card
            className="mb-4"
            title={`${bom.name} Bill of Materials`}
            subtitle={bom.description || undefined}
            actions={
              <div className="no-print flex flex-wrap items-center gap-2">
                {can("manager") && (
                  <>
                    <Button size="sm" variant="emerald" onClick={() => setAddingItem(true)}>
                      + Add / Edit BOM Item
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setEditingMeta(true)}>
                      Rename / Info
                    </Button>
                    <Button size="sm" variant="outline" className="text-[var(--rose)]" onClick={() => setConfirmDelete(true)}>
                      Delete BOM
                    </Button>
                  </>
                )}
                <Button size="sm" variant="outline" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => window.print()} title="Print this BOM">
                  Print BOM
                </Button>
              </div>
            }
          >
            {bom.items.length === 0 ? (
              <Empty title="No items in this BOM yet">
                {can("manager") ? 'Click "+ Add / Edit BOM Item" above to link parts from Inventory.' : "A manager can add items to this BOM."}
              </Empty>
            ) : (
              <Table className="max-h-[460px] overflow-auto">
                <thead>
                  <tr>
                    <Th>Sr</Th>
                    <Th>Item Code</Th>
                    <Th>Item Name</Th>
                    <Th>Category</Th>
                    <Th>Unit</Th>
                    <Th className="text-right">Qty / 1 {bom.name}</Th>
                    <Th className="text-right">Required</Th>
                    <Th className="text-right">Current Stock</Th>
                    <Th className="text-right">Shortage</Th>
                    <Th className="text-right">Can Make</Th>
                    <Th className="text-right">Cost</Th>
                    <Th>Status</Th>
                    <Th>Location</Th>
                    {can("manager") && <Th className="no-print">Actions</Th>}
                  </tr>
                </thead>
                <tbody>
                  {lineDrag.ordered.map((b, i) => {
                    const { dragClass, ...dragRow } = lineDrag.rowProps(b);
                    return (
                    <tr key={b.line_id} {...dragRow} className={cx("hover:bg-[#2563eb]/[0.04]", dragClass)}>
                      <Td className="whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {can("manager") && (
                            <span
                              {...lineDrag.handleProps(b)}
                              className="no-print -ml-1 flex cursor-grab touch-none items-center rounded-[4px] py-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--primary)] active:cursor-grabbing"
                            >
                              <GripVertical size={15} />
                            </span>
                          )}
                          {i + 1}
                        </div>
                      </Td>
                      <Td className="whitespace-nowrap font-mono font-bold">
                        <Link to={`/items/${encodeURIComponent(b.item_code)}`} className="text-[var(--primary)] hover:underline">
                          {b.item_code}
                        </Link>
                      </Td>
                      <Td>
                        <div className="flex items-center gap-2">
                          {b.photo_url && (
                            <img
                              src={b.photo_url}
                              alt=""
                              title="View photo"
                              onClick={() => {
                                const found = allItems.find((it) => it.item_code === b.item_code);
                                if (found) setPhotoItem(found);
                              }}
                              className="no-print h-[26px] w-[26px] shrink-0 cursor-pointer rounded-[5px] border border-[var(--border)] object-cover"
                            />
                          )}
                          <Link to={`/items/${encodeURIComponent(b.item_code)}`} className="hover:text-[var(--primary)] hover:underline">
                            {b.item_name}
                          </Link>
                        </div>
                      </Td>
                      <Td>{b.category_name}</Td>
                      <Td>{b.unit}</Td>
                      <Td className="text-right">
                        {can("manager") ? (
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={lineEdits[b.item_code] ?? String(b.qty_per_unit)}
                            onChange={(e) => setLineEdits((x) => ({ ...x, [b.item_code]: e.target.value }))}
                            onBlur={(e) => {
                              const v = e.target.value;
                              if (v !== "" && Number(v) !== b.qty_per_unit) {
                                setLineQty.mutate({ item_code: b.item_code, qty: Number(v) });
                              }
                              setLineEdits((x) => {
                                const { [b.item_code]: _, ...rest } = x;
                                void _;
                                return rest;
                              });
                            }}
                            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                            className="no-print w-[68px] rounded-[6px] border border-[var(--border)] bg-[var(--surface)] px-1.5 py-[3px] text-right text-[12.5px] font-bold text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                          />
                        ) : (
                          <span>{num(b.qty_per_unit)}</span>
                        )}
                        {can("manager") && <span className="print-only-inline">{num(b.qty_per_unit)}</span>}
                      </Td>
                      <Td className="text-right">{num(b.required_total)}</Td>
                      <Td className="text-right font-bold">{num(b.current_stock)}</Td>
                      <Td
                        className="text-right"
                        style={{ color: b.shortage > 0 ? "var(--rose)" : "inherit", fontWeight: b.shortage > 0 ? 700 : 400 }}
                      >
                        {num(b.shortage)}
                      </Td>
                      <Td className="text-right">{num(b.can_make)}</Td>
                      <Td className="text-right">{money(b.line_cost)}</Td>
                      <Td><StatusBadge status={b.status} /></Td>
                      <Td>{b.lab_location || "-"}</Td>
                      {can("manager") && (
                        <Td className="no-print whitespace-nowrap">
                          <div className="flex items-center gap-1">
                            <div className="flex flex-col">
                              <button
                                type="button"
                                title="Move up"
                                aria-label={`Move ${b.item_code} up`}
                                disabled={i === 0 || lineDrag.busy}
                                onClick={() => lineDrag.step(b.item_code, -1)}
                                className="rounded-[4px] px-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--primary)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--muted)]"
                              >
                                <ChevronUp size={15} />
                              </button>
                              <button
                                type="button"
                                title="Move down"
                                aria-label={`Move ${b.item_code} down`}
                                disabled={i === lineDrag.ordered.length - 1 || lineDrag.busy}
                                onClick={() => lineDrag.step(b.item_code, 1)}
                                className="rounded-[4px] px-1 text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--primary)] disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[var(--muted)]"
                              >
                                <ChevronDown size={15} />
                              </button>
                            </div>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setLineQty.mutate({ item_code: b.item_code, qty: 0 })}
                              title="Remove from BOM"
                            >
                              &times;
                            </Button>
                          </div>
                        </Td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </Card>

          {/* 1-Click Build History */}
          <BuildHistory className="no-print" />

          {building && <BuildDialog bom={bom} onClose={() => setBuilding(false)} />}
          {addingItem && <AddBomItemModal bomName={bom.name} bomId={bom.id} onClose={() => setAddingItem(false)} />}
          {editingMeta && <EditBom bom={bom} onClose={() => setEditingMeta(false)} />}
          {photoItem && <PhotoLightboxModal item={photoItem} onClose={() => setPhotoItem(null)} />}
          <Confirm
            open={confirmDelete}
            danger
            title={`Delete BOM "${bom.name}"?`}
            confirmLabel="Delete BOM"
            loading={removeBom.isPending}
            onClose={() => setConfirmDelete(false)}
            onConfirm={() => removeBom.mutate(undefined)}
            body="Inventory items and stock history stay safe; only this BOM template is removed."
          />
        </>
      )}

      {creating && <NewBom boms={boms} onClose={() => setCreating(false)} onCreated={(b) => onSelectBom(b)} />}
    </>
  );
}

function AddBomItemModal({ bomName, bomId, onClose }: { bomName: string; bomId: number; onClose: () => void }) {
  const { data: items = [] } = useItems();
  const [code, setCode] = useState("");
  const [qty, setQty] = useState("1");

  const save = useAction(
    () => api.put<BomDetail>(`/boms/${bomId}/items`, { item_code: code, qty_per_unit: Number(qty) || 0 }),
    { ok: `Updated ${bomName} BOM`, onDone: onClose },
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`Add / Update Item in ${bomName} BOM`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="addBomItemForm" variant="primary" disabled={!code} loading={save.isPending}>
            Save to {bomName} BOM
          </Button>
        </>
      }
    >
      <form
        id="addBomItemForm"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (code) save.mutate(undefined);
        }}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      >
        <Field label="Select Inventory Item *" className="sm:col-span-2">
          <ItemPicker
            value={code}
            autoFocus
            onChange={(c) => {
              setCode(c);
              const it = items.find((x) => x.item_code === c);
              const existing = it?.bom_qtys?.[bomName];
              setQty(existing ? String(existing) : "1");
            }}
            placeholder="Search item code, name, Mfr part…"
          />
        </Field>
        <Field label={`Qty per 1 ${bomName} * (0 to remove)`}>
          <Input type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} required />
        </Field>
        <div className="sm:col-span-2">
          <ErrorBox error={save.error} />
        </div>
      </form>
    </Modal>
  );
}

export function NewBom({ boms, onClose, onCreated }: { boms: Bom[]; onClose: () => void; onCreated: (b: BomDetail) => void }) {
  const [f, setF] = useState({ name: "", description: "", clone_from: "" });
  const save = useAction(
    () => api.post<BomDetail>("/boms", { ...f, clone_from: f.clone_from ? Number(f.clone_from) : null }),
    { ok: (b) => `Created BOM "${b.name}"`, onDone: (b) => (onClose(), onCreated(b)) },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Create New Product / BOM"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="newbom" loading={save.isPending}>
            Create BOM
          </Button>
        </>
      }
    >
      <form id="newbom" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="BOM / Product Name *">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. NR12, NR16, Gimbal-V2" required />
        </Field>
        <Field label="Clone Items From (Optional)">
          <Select value={f.clone_from} onChange={(e) => setF({ ...f, clone_from: e.target.value })}>
            <option value="">-- Start Empty --</option>
            {boms.map((b) => (
              <option key={b.id} value={b.id}>
                Copy from {b.name} ({b.total_bom_items} items)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description / Notes" className="sm:col-span-2">
          <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="e.g. 12-Channel CRPA Assembly" />
        </Field>
        <div className="sm:col-span-2">
          <ErrorBox error={save.error} />
        </div>
      </form>
    </Modal>
  );
}

function BuildHistory({ bomId, className }: { bomId?: number; className?: string }) {
  const { can } = useAuth();
  const { data, isLoading } = useQuery({
    queryKey: ["builds", bomId],
    queryFn: () => api.get<BuildLog[]>(`/builds${bomId ? `?bom_id=${bomId}` : ""}`),
  });
  const [undo, setUndo] = useState<BuildLog | null>(null);
  const doUndo = useAction((id: number) => api.del(`/builds/${id}`), {
    ok: "Build undone. Stock restored.",
    onDone: () => setUndo(null),
  });

  return (
    <Card title="1-Click Build History" className={className}>
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <div className="text-[13px] text-[var(--muted)]">No 1-Click CRPA builds logged yet.</div>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Date/Time</Th>
              <Th>CRPA</Th>
              <Th>Qty Built</Th>
              <Th>Built By</Th>
              <Th>Notes</Th>
              {can("manager") && <Th>Action</Th>}
            </tr>
          </thead>
          <tbody>
            {data.map((l) => (
              <tr key={l.id} className="hover:bg-[#2563eb]/[0.04]">
                <Td className="whitespace-nowrap font-mono">{dateTime(l.created_at)}</Td>
                <Td className="font-bold">{l.bom_name || l.crpa}</Td>
                <Td className="tabular-nums">{num(l.qty_built)}</Td>
                <Td>{l.built_by || "-"}</Td>
                <Td className="max-w-[18rem] truncate">{l.notes || "-"}</Td>
                {can("manager") && (
                  <Td>
                    <Button size="sm" variant="rose" onClick={() => setUndo(l)}>
                      Undo / Remove
                    </Button>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Confirm
        open={!!undo}
        danger
        title={`Remove 1-Click Build (${undo?.qty_built}× ${undo?.bom_name || undo?.crpa})?`}
        confirmLabel="Undo / Remove"
        loading={doUndo.isPending}
        onClose={() => setUndo(null)}
        onConfirm={() => undo && doUndo.mutate(undo.id)}
        body={
          undo && (
            <>
              All <b>{undo.tx_count} OUT transaction(s)</b> created by this build will be deleted and stock will be restored to its previous levels.
            </>
          )
        }
      />
    </Card>
  );
}

function EditBom({ bom, onClose }: { bom: BomDetail; onClose: () => void }) {
  const [f, setF] = useState({ name: bom.name, description: bom.description, planned_qty: String(bom.planned_qty) });
  const save = useAction(() => api.put(`/boms/${bom.id}`, { ...f, planned_qty: Number(f.planned_qty) || 0 }), {
    ok: "BOM saved.",
    onDone: onClose,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${bom.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="editbom" loading={save.isPending}>
            Save
          </Button>
        </>
      }
    >
      <form id="editbom" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="space-y-3">
        <Field label="Name" hint="Renaming keeps every past entry linked">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Description">
          <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Planned quantity">
          <Input type="number" min="0" value={f.planned_qty} onChange={(e) => setF({ ...f, planned_qty: e.target.value })} />
        </Field>
        <ErrorBox error={save.error} />
      </form>
    </Modal>
  );
}

export function BuildDialog({ bom, onClose }: { bom: BomDetail; onClose: () => void }) {
  const { can, user } = useAuth();
  const [qty, setQty] = useState(String(Math.max(1, bom.planned_qty || 1)));
  const [notes, setNotes] = useState("");
  const [allowNeg, setAllowNeg] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  const preview = useMemo(() => bom.items.map((l) => ({ ...l, need: l.qty_per_unit * n, after: l.current_stock - l.qty_per_unit * n })), [bom, n]);
  const short = preview.filter((p) => p.after < 0);
  const build = useAction(() => api.post<BuildResult>(`/boms/${bom.id}/build`, { qty: n, notes, allow_negative: allowNeg }), {
    ok: (r) => `Built ${r.qty_built}× ${r.crpa} — ${r.transactions_created} OUT entries logged`,
    onDone: setResult,
  });

  if (result) {
    return (
      <Modal open onClose={onClose} title="Build Complete" footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
        <p className="text-[13.5px]">
          <b>{result.qty_built} × {result.crpa}</b> built. {result.transactions_created} OUT entries were saved together. If this was a mistake, undo it from Build History and every part goes back into stock.
        </p>
        {result.short_items_warning.length > 0 && (
          <p className="mt-2.5 text-[13px] text-[var(--amber)]">Some parts went below zero because negative stock was allowed.</p>
        )}
      </Modal>
    );
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`1-Click Build & Deduct — ${bom.name} CRPA`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={build.isPending}
            disabled={n < 1 || (short.length > 0 && !allowNeg)}
            onClick={() => build.mutate(undefined)}
          >
            Confirm Build &amp; Deduct Stock
          </Button>
        </>
      }
    >
      <p className="mb-3 mt-0 text-[13px] text-[var(--muted)]">
        This will automatically log <strong>{bom.total_bom_items} OUT transactions</strong> for all BOM components of <strong>{bom.name}</strong>.
        Max buildable from current stock: <strong>{num(bom.max_buildable)}</strong>.
      </p>
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={`Units Built (${bom.name}) *`}>
          <Input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Built / Entered By">
          <Input value={user?.display_name ?? ""} disabled />
        </Field>
        <Field label="Batch / Serial / Notes" className="sm:col-span-2">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Assembly Batch #12 / Serial 001-005" />
        </Field>
        {can("manager") && (
          <div className="sm:col-span-2">
            <Checkbox label="Allow deduction even if some item stock goes negative" checked={allowNeg} onChange={setAllowNeg} />
          </div>
        )}
      </div>
      {short.length > 0 && !allowNeg && (
        <div className="mb-3 rounded-[8px] border border-[var(--rose)]/30 bg-[var(--rose-soft)] p-2.5 text-[12.5px] font-medium text-[var(--rose-text)]">
          Not enough stock for {short.length} item(s). {can("manager") ? "Tick \"Allow deduction... negative\" above to override." : "Ask a manager if negative stock override is needed."}
        </div>
      )}
      <Table className="max-h-[240px] overflow-auto">
        <thead>
          <tr>
            <Th>Code</Th>
            <Th>Item</Th>
            <Th className="text-right">Deduct</Th>
            <Th className="text-right">In Stock</Th>
            <Th>Check</Th>
          </tr>
        </thead>
        <tbody>
          {preview.map((i) => {
            const ok = i.current_stock >= i.need;
            return (
              <tr key={i.line_id}>
                <Td className="font-mono">{i.item_code}</Td>
                <Td>{i.item_name}</Td>
                <Td className="text-right">
                  <strong>-{num(i.need)}</strong> {i.unit}
                </Td>
                <Td className="text-right">{num(i.current_stock)}</Td>
                <Td>
                  {ok ? <Badge tone="green">OK</Badge> : <Badge tone="red">SHORT ({num(i.need - i.current_stock)})</Badge>}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      <div className="mt-2">
        <ErrorBox error={build.error} />
      </div>
    </Modal>
  );
}
