import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Download, Plus, Trash2, Undo2 } from "lucide-react";
import { api, download, qs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useItems, useVendors } from "../lib/hooks";
import type { Bom, Page, Tx } from "../lib/types";
import { date, money, num, today } from "../lib/format";
import { Button, Card, Checkbox, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { ItemPicker } from "../components/ItemPicker";

const PAGE = 50;

export function TransactionsPage() {
  const { can } = useAuth();
  const [f, setF] = useState({ type: "", search: "", project: "", date_from: "", date_to: "" });
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState(false);
  const [del, setDel] = useState<Tx | null>(null);
  const [undo, setUndo] = useState<Tx | null>(null); // an OUT that came from a 1-click build
  const set = (k: keyof typeof f) => (v: string) => (setF((x) => ({ ...x, [k]: v })), setOffset(0));

  const { data, isLoading, error } = useQuery({
    queryKey: ["transactions", f, offset],
    queryFn: () => api.get<Page<Tx>>(`/transactions${qs({ ...f, limit: PAGE, offset })}`),
    placeholderData: (prev) => prev,
  });
  const remove = useAction((id: number) => api.del(`/transactions/${id}`), { ok: "Entry deleted. Stock updated.", onDone: () => setDel(null) });
  // Build entries are reversed as a group: undoing the build removes every OUT it made.
  const undoBuild = useAction((buildId: number) => api.del<{ transactions_deleted: number }>(`/builds/${buildId}`), {
    ok: (r) => `Build undone: ${r.transactions_deleted} entries removed, stock restored.`,
    onDone: () => setUndo(null),
  });

  return (
    <>
      <PageHeader
        title="Transactions"
        subtitle="Every IN and OUT, newest first. Stock is always calculated from these."
        actions={
          <>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/csv/transactions")}>CSV</Button>
            {can("operator") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>New entry</Button>}
          </>
        }
      />
      <Card padded={false}>
        <div className="grid grid-cols-2 gap-2 border-b border-slate-200 p-3 dark:border-slate-800 md:grid-cols-5">
          <Input placeholder="Search item, party, purpose…" value={f.search} onChange={(e) => set("search")(e.target.value)} className="col-span-2" />
          <Select value={f.type} onChange={(e) => set("type")(e.target.value)}>
            <option value="">IN + OUT</option>
            <option value="IN">IN only</option>
            <option value="OUT">OUT only</option>
          </Select>
          <Input type="date" value={f.date_from} onChange={(e) => set("date_from")(e.target.value)} aria-label="From date" />
          <Input type="date" value={f.date_to} onChange={(e) => set("date_to")(e.target.value)} aria-label="To date" />
        </div>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <div className="p-4"><ErrorBox error={error} /></div>
        ) : !data?.rows.length ? (
          <Empty title="No entries match" />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th><Th>Type</Th><Th>Item</Th><Th className="text-right">Qty</Th><Th className="text-right">Rate</Th><Th className="text-right">Value</Th>
                  <Th>Project</Th><Th>From / To</Th><Th>Purpose</Th><Th>By</Th>{can("manager") && <Th />}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <Td className="whitespace-nowrap">{date(t.tx_date)}</Td>
                    <Td><StatusBadge status={t.tx_type} /></Td>
                    <Td>
                      <Link to={`/items/${encodeURIComponent(t.item_code)}`} className="font-mono text-xs text-brand-600 hover:underline">{t.item_code}</Link>
                      <div className="max-w-[14rem] truncate text-xs text-slate-500">{t.item_name}</div>
                    </Td>
                    <Td className="text-right font-medium">{num(t.quantity)} <span className="text-xs text-slate-500">{t.unit}</span></Td>
                    <Td className="text-right">{t.unit_price ? money(t.unit_price) : "—"}</Td>
                    <Td className="text-right">{t.total_value ? money(t.total_value) : "—"}</Td>
                    <Td>{t.project}</Td>
                    <Td className="max-w-[10rem] truncate">{t.party}</Td>
                    <Td className="max-w-[16rem] truncate" >
                      <span title={t.purpose}>{t.purpose}</span>
                      {t.po_id && <Link to={`/purchase-orders/${t.po_id}`} className="ml-1 text-xs text-brand-600 hover:underline">PO</Link>}
                    </Td>
                    <Td className="whitespace-nowrap">{t.entered_by}</Td>
                    {can("manager") && (
                      <Td>
                        {t.build_id ? (
                          <button onClick={() => setUndo(t)} className="rounded p-1 text-slate-400 hover:bg-amber-50 hover:text-amber-700 dark:hover:bg-amber-950" aria-label="Undo the whole build" title="Undo the whole build">
                            <Undo2 className="h-4 w-4" />
                          </button>
                        ) : (
                          <button onClick={() => setDel(t)} className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950" aria-label="Delete entry" title="Delete entry">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
              <span className="text-slate-500">
                {offset + 1}–{Math.min(offset + PAGE, data.total)} of {num(data.total)}
              </span>
              <div className="flex gap-2">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button>
                <Button size="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {adding && <TxForm open onClose={() => setAdding(false)} />}
      <Confirm
        open={!!undo}
        danger
        title={`Undo the ${undo?.project || ""} build?`}
        confirmLabel="Undo build"
        loading={undoBuild.isPending}
        onClose={() => setUndo(null)}
        onConfirm={() => undo?.build_id && undoBuild.mutate(undo.build_id)}
        body="This entry came from a 1-click build. Undoing removes every OUT entry of that build, for all its parts, and puts the stock back. It's recorded in the audit log."
      />
      <Confirm
        open={!!del}
        danger
        title="Delete this entry?"
        confirmLabel="Delete entry"
        loading={remove.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => del && remove.mutate(del.id)}
        body={del && <>The {del.tx_type} of <b>{num(del.quantity)} {del.unit}</b> of <b>{del.item_code}</b> on {date(del.tx_date)} will be removed and stock recalculated. This is recorded in the audit log.</>}
      />
    </>
  );
}

/**
 * The IN/OUT form, used from the dashboard, item page, scan page and here.
 * Stock can't go below zero unless a manager ticks "allow negative".
 */
export function TxForm({ open, onClose, initialType = "OUT", initialItem = "" }: { open: boolean; onClose: () => void; initialType?: "IN" | "OUT"; initialItem?: string }) {
  const { can } = useAuth();
  const { data: items = [] } = useItems();
  const { data: vendors = [] } = useVendors();
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });
  const [f, setF] = useState({ tx_type: initialType, item_code: initialItem, quantity: "", tx_date: today(), project: "General", unit_price: "", party: "", purpose: "", allow_negative: false });
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const item = items.find((i) => i.item_code === f.item_code);
  const save = useAction((body: typeof f) => api.post<Tx>("/transactions", { ...body, unit_price: body.unit_price === "" ? null : body.unit_price }), {
    ok: (t) => `${t.tx_type} ${num(t.quantity)} ${t.unit} of ${t.item_code} saved.`,
    onDone: onClose,
  });

  const qty = Number(f.quantity);
  const after = item && qty > 0 ? item.current_stock + (f.tx_type === "IN" ? qty : -qty) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(f);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={f.tx_type === "IN" ? "Receive stock (IN)" : "Issue stock (OUT)"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="txform" loading={save.isPending}>Save entry</Button>
        </>
      }
    >
      <form id="txform" onSubmit={submit} className="grid grid-cols-2 gap-3">
        <div className="col-span-2 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
          {(["IN", "OUT"] as const).map((t) => (
            <button key={t} type="button" onClick={() => set("tx_type")(t)} className={`rounded-md py-1.5 text-sm font-medium ${f.tx_type === t ? "bg-white shadow dark:bg-slate-900" : "text-slate-500"}`}>
              {t === "IN" ? "IN · received" : "OUT · issued"}
            </button>
          ))}
        </div>
        <Field label="Item" className="col-span-2">
          <ItemPicker value={f.item_code} onChange={(c, it) => (set("item_code")(c), it && f.tx_type === "IN" && !f.unit_price && set("unit_price")(it.unit_price ? String(it.unit_price) : ""))} autoFocus={!initialItem} />
        </Field>
        <Field label={`Quantity${item ? ` (${item.unit})` : ""}`} hint={item && <>In stock: <b>{num(item.current_stock)}</b>{after !== null && <> → after: <b className={after < 0 ? "text-red-600" : ""}>{num(after)}</b></>}</>}>
          <Input type="number" inputMode="decimal" step="any" min="0" value={f.quantity} onChange={(e) => set("quantity")(e.target.value)} required autoFocus={!!initialItem} />
        </Field>
        <Field label="Date">
          <Input type="date" value={f.tx_date} onChange={(e) => set("tx_date")(e.target.value)} required />
        </Field>
        <Field label="Project / BOM">
          <Input list="tx-projects" value={f.project} onChange={(e) => set("project")(e.target.value)} />
          <datalist id="tx-projects">
            <option value="General" />
            {boms.map((b) => <option key={b.id} value={b.name} />)}
          </datalist>
        </Field>
        {f.tx_type === "IN" ? (
          <Field label="Unit price" hint="Updates the item's price">
            <Input type="number" inputMode="decimal" step="any" min="0" value={f.unit_price} onChange={(e) => set("unit_price")(e.target.value)} />
          </Field>
        ) : <div />}
        <Field label={f.tx_type === "IN" ? "Received from" : "Issued to"} className="col-span-2">
          <Input list="tx-parties" value={f.party} onChange={(e) => set("party")(e.target.value)} placeholder={f.tx_type === "IN" ? "Vendor or person" : "Person or team"} />
          <datalist id="tx-parties">{vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist>
        </Field>
        <Field label="Purpose / remarks" className="col-span-2">
          <Input value={f.purpose} onChange={(e) => set("purpose")(e.target.value)} placeholder="e.g. Bill no., batch, reason" />
        </Field>
        {f.tx_type === "OUT" && can("manager") && (
          <div className="col-span-2">
            <Checkbox label="Allow stock to go negative (correction)" checked={f.allow_negative} onChange={set("allow_negative")} />
          </div>
        )}
        <div className="col-span-2"><ErrorBox error={save.error} /></div>
      </form>
    </Modal>
  );
}
