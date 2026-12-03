import { useMemo, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Copy, Hammer, Plus, Printer, Trash2, Undo2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { Bom, BomDetail, BuildLog, BuildResult } from "../lib/types";
import { cx, dateTime, money, num } from "../lib/format";
import { Badge, Button, Card, Checkbox, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Table, Tabs, Td, Th } from "../components/ui";
import { ItemPicker } from "../components/ItemPicker";

const useBoms = () => useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });

export function BomsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState<"boms" | "builds">("boms");
  const { data: boms, isLoading, error } = useBoms();
  const [creating, setCreating] = useState(false);
  const [plans, setPlans] = useState<Record<number, string>>({});

  const savePlans = useAction(() => api.put<Bom[]>("/boms/plan", { plans: Object.fromEntries(Object.entries(plans).map(([k, v]) => [k, Number(v) || 0])) }), {
    ok: "Build plan saved. Shortages updated.",
    onDone: () => setPlans({}),
  });
  const move = useAction((ids: number[]) => api.put("/boms/order", { ids }));
  const moveBy = (idx: number, d: -1 | 1) => {
    if (!boms) return;
    const ids = boms.map((b) => b.id);
    [ids[idx], ids[idx + d]] = [ids[idx + d], ids[idx]];
    move.mutate(ids);
  };
  const dirty = Object.keys(plans).length > 0;

  return (
    <>
      <PageHeader
        title="BOMs & builds"
        subtitle="Bill of materials for each product, how many you plan to build, and one-click builds that deduct every part at once."
        actions={can("manager") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New BOM</Button>}
      />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: "boms", label: "BOMs" }, { id: "builds", label: "Build history" }]} />
      {tab === "builds" ? (
        <BuildHistory />
      ) : isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !boms?.length ? (
        <Card><Empty title="No BOMs yet">A BOM lists the parts (and how many of each) that go into one unit of a product, like NR4 or NR8.</Empty></Card>
      ) : (
        <Card
          padded={false}
          actions={dirty && (
            <>
              <Button size="sm" onClick={() => setPlans({})}>Discard</Button>
              <Button size="sm" variant="primary" loading={savePlans.isPending} onClick={() => savePlans.mutate(undefined)}>Save plan</Button>
            </>
          )}
          title="Planned quantities drive the shortage list"
        >
          <Table>
            <thead>
              <tr>
                {can("manager") && <Th />}
                <Th>BOM</Th><Th className="text-right">Parts</Th><Th className="text-right">Unit cost</Th><Th className="w-28 text-right">Planned</Th>
                <Th className="text-right">Can build now</Th><Th className="text-right">Short items</Th><Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {boms.map((b, idx) => (
                <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  {can("manager") && (
                    <Td className="w-16">
                      <div className="flex">
                        <button disabled={idx === 0 || move.isPending} onClick={() => moveBy(idx, -1)} className="rounded p-1 disabled:opacity-20" aria-label="Move up"><ArrowUp className="h-3.5 w-3.5" /></button>
                        <button disabled={idx === boms.length - 1 || move.isPending} onClick={() => moveBy(idx, 1)} className="rounded p-1 disabled:opacity-20" aria-label="Move down"><ArrowDown className="h-3.5 w-3.5" /></button>
                      </div>
                    </Td>
                  )}
                  <Td>
                    <Link to={`/boms/${b.id}`} className="font-semibold text-brand-600 hover:underline">{b.name}</Link>
                    {b.description && <div className="text-xs text-slate-500">{b.description}</div>}
                  </Td>
                  <Td className="text-right">{b.total_bom_items}</Td>
                  <Td className="text-right">{money(b.unit_cost)}</Td>
                  <Td className="text-right">
                    {can("manager") ? (
                      <Input type="number" min="0" className="h-8 w-24 text-right" value={plans[b.id] ?? String(b.planned_qty)} onChange={(e) => setPlans((p) => ({ ...p, [b.id]: e.target.value }))} />
                    ) : num(b.planned_qty)}
                  </Td>
                  <Td className="text-right text-base font-bold">{num(b.max_buildable)}</Td>
                  <Td className="text-right">{b.items_short ? <span className="text-red-600">{b.items_short}</span> : 0}</Td>
                  <Td><StatusBadge status={b.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {creating && <NewBom boms={boms ?? []} onClose={() => setCreating(false)} onCreated={(b) => navigate(`/boms/${b.id}`)} />}
    </>
  );
}

function NewBom({ boms, onClose, onCreated }: { boms: Bom[]; onClose: () => void; onCreated: (b: BomDetail) => void }) {
  const [f, setF] = useState({ name: "", description: "", clone_from: "" });
  const save = useAction(() => api.post<BomDetail>("/boms", { ...f, clone_from: f.clone_from ? Number(f.clone_from) : null }), {
    ok: (b) => `BOM ${b.name} created.`,
    onDone: (b) => (onClose(), onCreated(b)),
  });
  return (
    <Modal open onClose={onClose} title="New BOM" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="newbom" loading={save.isPending}>Create</Button></>}>
      <form id="newbom" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="space-y-3">
        <Field label="Name" hint="Short, e.g. NR4 or CTRL-BOARD-V2">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        </Field>
        <Field label="Description">
          <Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Copy parts from" hint="Start from an existing BOM's parts list">
          <Select value={f.clone_from} onChange={(e) => setF({ ...f, clone_from: e.target.value })}>
            <option value="">Start empty</option>
            {boms.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
        <ErrorBox error={save.error} />
      </form>
    </Modal>
  );
}

function BuildHistory({ bomId }: { bomId?: number }) {
  const { can } = useAuth();
  const { data, isLoading } = useQuery({ queryKey: ["builds", bomId], queryFn: () => api.get<BuildLog[]>(`/builds${bomId ? `?bom_id=${bomId}` : ""}`) });
  const [undo, setUndo] = useState<BuildLog | null>(null);
  const doUndo = useAction((id: number) => api.del(`/builds/${id}`), { ok: "Build undone. Parts are back in stock.", onDone: () => setUndo(null) });
  if (isLoading) return <Spinner />;
  return (
    <Card padded={false}>
      {data?.length ? (
        <Table>
          <thead>
            <tr><Th>When</Th><Th>BOM</Th><Th className="text-right">Units</Th><Th className="text-right">Entries</Th><Th>By</Th><Th>Notes</Th>{can("manager") && <Th />}</tr>
          </thead>
          <tbody>
            {data.map((b) => (
              <tr key={b.id}>
                <Td className="whitespace-nowrap">{dateTime(b.created_at)}</Td>
                <Td className="font-medium">{b.bom_name || b.crpa}</Td>
                <Td className="text-right font-semibold">{num(b.qty_built)}</Td>
                <Td className="text-right">{b.tx_count}</Td>
                <Td>{b.built_by}</Td>
                <Td className="max-w-[16rem] truncate">{b.notes}</Td>
                {can("manager") && (
                  <Td>
                    <Button size="sm" variant="ghost" icon={<Undo2 className="h-3.5 w-3.5" />} onClick={() => setUndo(b)}>Undo</Button>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <Empty title="No builds yet" />
      )}
      <Confirm
        open={!!undo}
        danger
        title="Undo this build?"
        confirmLabel="Undo build"
        loading={doUndo.isPending}
        onClose={() => setUndo(null)}
        onConfirm={() => undo && doUndo.mutate(undo.id)}
        body={undo && <>All {undo.tx_count} OUT entries from building <b>{num(undo.qty_built)} × {undo.bom_name || undo.crpa}</b> are removed together, so every part goes back into stock.</>}
      />
    </Card>
  );
}

export function BomPage() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data: bom, isLoading, error } = useQuery({ queryKey: ["bom", id], queryFn: () => api.get<BomDetail>(`/boms/${id}`) });
  const [tab, setTab] = useState<"parts" | "history">("parts");
  const [building, setBuilding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [line, setLine] = useState({ item_code: "", qty: "1" });
  const [lineEdits, setLineEdits] = useState<Record<string, string>>({});

  const setLineQty = useAction((v: { item_code: string; qty: string | number }) => api.put<BomDetail>(`/boms/${id}/items`, { item_code: v.item_code, qty_per_unit: v.qty }), {
    onDone: () => setLine({ item_code: "", qty: "1" }),
  });
  const remove = useAction(() => api.del(`/boms/${id}`), { ok: "BOM deleted.", onDone: () => navigate("/boms") });

  if (isLoading) return <Spinner />;
  if (error || !bom) return <ErrorBox error={error} />;

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2">{bom.name} <StatusBadge status={bom.status} /></span>}
        subtitle={bom.description || `${bom.total_bom_items} parts · unit cost ${money(bom.unit_cost)}`}
        actions={
          <>
            <Button icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Print</Button>
            {can("manager") && <Button icon={<Copy className="h-4 w-4" />} onClick={() => setEditing(true)}>Rename / plan</Button>}
            {can("manager") && <Button variant="ghost" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>Delete</Button>}
            {can("operator") && <Button variant="primary" icon={<Hammer className="h-4 w-4" />} disabled={!bom.items.length} onClick={() => setBuilding(true)}>Build</Button>}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs uppercase text-slate-500">Can build now</div>
          <div className="text-2xl font-bold">{num(bom.max_buildable)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs uppercase text-slate-500">Planned</div>
          <div className="text-2xl font-bold">{num(bom.planned_qty)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs uppercase text-slate-500">Short items</div>
          <div className={cx("text-2xl font-bold", bom.items_short > 0 && "text-red-600")}>{bom.items_short}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-xs uppercase text-slate-500">Cost per unit</div>
          <div className="text-2xl font-bold">{money(bom.unit_cost)}</div>
        </div>
      </div>

      <div className="no-print">
        <Tabs value={tab} onChange={setTab} tabs={[{ id: "parts", label: `Parts (${bom.items.length})` }, { id: "history", label: "Builds" }]} />
      </div>
      {tab === "history" ? (
        <BuildHistory bomId={bom.id} />
      ) : (
        <Card padded={false}>
          {can("manager") && (
            <form
              className="no-print flex flex-wrap items-end gap-2 border-b border-slate-200 p-3 dark:border-slate-800"
              onSubmit={(e: FormEvent) => (e.preventDefault(), line.item_code && setLineQty.mutate({ item_code: line.item_code, qty: line.qty }))}
            >
              <div className="min-w-[16rem] flex-1"><ItemPicker value={line.item_code} onChange={(c) => setLine((l) => ({ ...l, item_code: c }))} placeholder="Add a part…" /></div>
              <Input type="number" step="any" min="0" className="w-24" value={line.qty} onChange={(e) => setLine((l) => ({ ...l, qty: e.target.value }))} aria-label="Qty per unit" />
              <Button type="submit" variant="primary" icon={<Plus className="h-4 w-4" />} loading={setLineQty.isPending} disabled={!line.item_code}>Add / update</Button>
            </form>
          )}
          {bom.items.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>#</Th><Th>Part</Th><Th>Location</Th><Th className="text-right">Per unit</Th><Th className="text-right">For plan</Th>
                  <Th className="text-right">In stock</Th><Th className="text-right">Short</Th><Th className="text-right">Can make</Th><Th className="text-right">Cost</Th><Th>Status</Th>
                  {can("manager") && <Th className="no-print" />}
                </tr>
              </thead>
              <tbody>
                {bom.items.map((l) => (
                  <tr key={l.line_id} className={cx(l.status === "SHORT" && "bg-red-50/50 dark:bg-red-950/20")}>
                    <Td className="text-slate-400">{l.sr}</Td>
                    <Td>
                      <Link to={`/items/${encodeURIComponent(l.item_code)}`} className="font-mono text-xs text-brand-600 hover:underline">{l.item_code}</Link>
                      <div className="max-w-[18rem] truncate">{l.item_name}</div>
                    </Td>
                    <Td>{l.lab_location}</Td>
                    <Td className="text-right">
                      {can("manager") ? (
                        <Input
                          type="number"
                          step="any"
                          min="0"
                          className="no-print h-8 w-20 text-right"
                          value={lineEdits[l.item_code] ?? String(l.qty_per_unit)}
                          onChange={(e) => setLineEdits((x) => ({ ...x, [l.item_code]: e.target.value }))}
                          onBlur={(e) => {
                            const v = e.target.value;
                            if (v !== "" && Number(v) !== l.qty_per_unit) setLineQty.mutate({ item_code: l.item_code, qty: v });
                            setLineEdits((x) => {
                              const { [l.item_code]: _, ...rest } = x;
                              void _;
                              return rest;
                            });
                          }}
                        />
                      ) : null}
                      <span className={can("manager") ? "hidden print:inline" : ""}>{num(l.qty_per_unit)}</span>
                    </Td>
                    <Td className="text-right">{num(l.required_total)}</Td>
                    <Td className="text-right">{num(l.current_stock)} <span className="text-xs text-slate-500">{l.unit}</span></Td>
                    <Td className="text-right">{l.shortage > 0 ? <span className="font-semibold text-red-600">{num(l.shortage)}</span> : "—"}</Td>
                    <Td className="text-right">{num(l.can_make)}</Td>
                    <Td className="text-right">{money(l.line_cost)}</Td>
                    <Td><StatusBadge status={l.status} /></Td>
                    {can("manager") && (
                      <Td className="no-print">
                        <button onClick={() => setLineQty.mutate({ item_code: l.item_code, qty: 0 })} className="rounded p-1 text-slate-400 hover:text-red-600" aria-label={`Remove ${l.item_code}`} title="Remove from BOM">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No parts yet">{can("manager") ? "Add parts above with the quantity needed for ONE unit." : "A manager can add parts to this BOM."}</Empty>
          )}
        </Card>
      )}

      {building && <BuildDialog bom={bom} onClose={() => setBuilding(false)} />}
      {editing && <EditBom bom={bom} onClose={() => setEditing(false)} />}
      <Confirm
        open={confirmDelete}
        danger
        title={`Delete BOM ${bom.name}?`}
        confirmLabel="Delete BOM"
        loading={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => remove.mutate(undefined)}
        body="Its parts list is removed. Stock and past build entries are not touched, and build history keeps the BOM's name."
      />
    </>
  );
}

function EditBom({ bom, onClose }: { bom: BomDetail; onClose: () => void }) {
  const [f, setF] = useState({ name: bom.name, description: bom.description, planned_qty: String(bom.planned_qty) });
  const save = useAction(() => api.put(`/boms/${bom.id}`, { ...f, planned_qty: Number(f.planned_qty) || 0 }), { ok: "BOM saved.", onDone: onClose });
  return (
    <Modal open onClose={onClose} title={`Edit ${bom.name}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="editbom" loading={save.isPending}>Save</Button></>}>
      <form id="editbom" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="space-y-3">
        <Field label="Name" hint="Renaming keeps every past entry linked"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Description"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Planned quantity"><Input type="number" min="0" value={f.planned_qty} onChange={(e) => setF({ ...f, planned_qty: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </form>
    </Modal>
  );
}

/**
 * Build N units: shows exactly what will be deducted before anything happens.
 * The server does all the OUT entries in one transaction: all or nothing.
 */
function BuildDialog({ bom, onClose }: { bom: BomDetail; onClose: () => void }) {
  const { can } = useAuth();
  const [qty, setQty] = useState(String(Math.max(1, Math.min(bom.max_buildable || 1, bom.planned_qty || 1))));
  const [notes, setNotes] = useState("");
  const [allowNeg, setAllowNeg] = useState(false);
  const [result, setResult] = useState<BuildResult | null>(null);
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  const preview = useMemo(() => bom.items.map((l) => ({ ...l, need: l.qty_per_unit * n, after: l.current_stock - l.qty_per_unit * n })), [bom, n]);
  const short = preview.filter((p) => p.after < 0);
  const build = useAction(() => api.post<BuildResult>(`/boms/${bom.id}/build`, { qty: n, notes, allow_negative: allowNeg }), {
    ok: (r) => `Built ${r.qty_built} × ${r.crpa}. ${r.transactions_created} parts deducted.`,
    onDone: setResult,
  });

  if (result) {
    return (
      <Modal open onClose={onClose} title="Build done" footer={<Button variant="primary" onClick={onClose}>Close</Button>}>
        <p className="text-sm">
          <b>{result.qty_built} × {result.crpa}</b> built. {result.transactions_created} OUT entries were saved together. If this was a mistake, undo it from Build history and every part goes back.
        </p>
        {result.short_items_warning.length > 0 && <p className="mt-3 text-sm text-amber-700">Some parts went below zero because negative stock was allowed.</p>}
      </Modal>
    );
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Build ${bom.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={<Hammer className="h-4 w-4" />} loading={build.isPending} disabled={n < 1 || (short.length > 0 && !allowNeg)} onClick={() => build.mutate(undefined)}>
            Build {n} unit{n === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-[8rem_1fr]">
        <Field label="Units to build" hint={`You can build ${bom.max_buildable} now`}>
          <Input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Field label="Notes (optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Batch, serial range, who it's for…" /></Field>
      </div>
      {short.length > 0 && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          Not enough stock for {short.length} part{short.length === 1 ? "" : "s"}. Nothing will be deducted unless {can("manager") ? "you allow negative stock below" : "a manager allows negative stock"}.
          {can("manager") && <div className="mt-2"><Checkbox label="Allow negative stock for this build" checked={allowNeg} onChange={setAllowNeg} /></div>}
        </div>
      )}
      <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <Table>
          <thead><tr><Th>Part</Th><Th className="text-right">Deduct</Th><Th className="text-right">Stock now</Th><Th className="text-right">After</Th></tr></thead>
          <tbody>
            {preview.map((p) => (
              <tr key={p.line_id}>
                <Td><span className="font-mono text-xs">{p.item_code}</span> <span className="text-slate-500">{p.item_name}</span></Td>
                <Td className="text-right font-medium">{num(p.need)}</Td>
                <Td className="text-right">{num(p.current_stock)}</Td>
                <Td className="text-right">{p.after < 0 ? <Badge tone="red">{num(p.after)}</Badge> : num(p.after)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      <div className="mt-3"><ErrorBox error={build.error} /></div>
    </Modal>
  );
}
