import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, download, qs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useItems, useVendors } from "../lib/hooks";
import { useGlobalSearch } from "../lib/search";
import type { Bom, Page, Tx } from "../lib/types";
import { date, money, num, today } from "../lib/format";
import { Button, Card, Checkbox, Confirm, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { ItemPicker } from "../components/ItemPicker";

const PAGE = 50;

export function TransactionsPage() {
  const { can } = useAuth();
  const { query: globalSearch } = useGlobalSearch();
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });
  const [f, setF] = useState({ type: "", project: "", date_from: "", date_to: "" });
  const [offset, setOffset] = useState(0);
  const [adding, setAdding] = useState<"IN" | "OUT" | null>(null);
  const [del, setDel] = useState<Tx | null>(null);
  const [undo, setUndo] = useState<Tx | null>(null);

  const set = (k: keyof typeof f) => (v: string) => {
    setF((x) => ({ ...x, [k]: v }));
    setOffset(0);
  };

  const { data, isLoading, error } = useQuery({
    queryKey: ["transactions", f, globalSearch, offset],
    queryFn: () => api.get<Page<Tx>>(`/transactions${qs({ ...f, search: globalSearch.trim(), limit: PAGE, offset })}`),
    placeholderData: (prev) => prev,
  });

  const remove = useAction((id: number) => api.del(`/transactions/${id}`), { ok: "Transaction deleted", onDone: () => setDel(null) });
  const undoBuild = useAction((buildId: number) => api.del<{ transactions_deleted: number }>(`/builds/${buildId}`), {
    ok: (r) => `Build undone: ${r.transactions_deleted} entries removed, stock restored.`,
    onDone: () => setUndo(null),
  });

  return (
    <>
      <Card>
        {/* Old-app Toolbar */}
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Select value={f.type} onChange={(e) => set("type")(e.target.value)} className="w-auto">
            <option value="">All Types (IN + OUT)</option>
            <option value="IN">IN Only</option>
            <option value="OUT">OUT Only</option>
          </Select>

          <Select value={f.project} onChange={(e) => set("project")(e.target.value)} className="w-auto">
            <option value="">All CRPA / BOM</option>
            {boms.map((b) => (
              <option key={b.id} value={b.name}>
                {b.name}
              </option>
            ))}
            <option value="General">General</option>
          </Select>

          <Input type="date" value={f.date_from} onChange={(e) => set("date_from")(e.target.value)} aria-label="From date" className="w-auto" />
          <Input type="date" value={f.date_to} onChange={(e) => set("date_to")(e.target.value)} aria-label="To date" className="w-auto" />

          <span className="ml-auto text-[12.5px] text-[var(--muted)]">
            {data ? `${num(data.total)} transaction(s)` : ""}
          </span>

          {can("operator") && (
            <>
              <Button size="sm" variant="emerald" onClick={() => setAdding("IN")}>
                + Stock IN
              </Button>
              <Button size="sm" variant="rose" onClick={() => setAdding("OUT")}>
                - Stock OUT
              </Button>
            </>
          )}
          <Button size="sm" variant="outline" onClick={() => download("/export/csv/transactions")}>
            &#8681; CSV
          </Button>
        </div>

        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !data?.rows.length ? (
          <Empty title="No transactions match" />
        ) : (
          <>
            <Table className="max-h-[calc(100vh-240px)] overflow-auto">
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Type</Th>
                  <Th>Item Code</Th>
                  <Th>Item Name</Th>
                  <Th className="text-right">Qty</Th>
                  <Th>Unit</Th>
                  <Th className="text-right">Rate</Th>
                  <Th>CRPA / Project</Th>
                  <Th>Received From / Issued To</Th>
                  <Th>Purpose / Remarks</Th>
                  <Th>Entered By</Th>
                  {can("manager") && <Th />}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((t) => (
                  <tr key={t.id} className="hover:bg-[#2563eb]/[0.04]">
                    <Td className="whitespace-nowrap font-mono">{date(t.tx_date)}</Td>
                    <Td><StatusBadge status={t.tx_type} /></Td>
                    <Td className="whitespace-nowrap font-mono font-semibold">
                      <Link to={`/items/${encodeURIComponent(t.item_code)}`} className="text-[var(--primary)] hover:underline">
                        {t.item_code}
                      </Link>
                    </Td>
                    <Td>{t.item_name || ""}</Td>
                    <Td className="text-right font-bold">{num(t.quantity)}</Td>
                    <Td>{t.unit || ""}</Td>
                    <Td className="text-right">{t.unit_price ? money(t.unit_price) : "-"}</Td>
                    <Td>{t.project || t.crpa || "-"}</Td>
                    <Td>{t.party || "-"}</Td>
                    <Td>
                      <span>{t.purpose || "-"}</span>
                      {t.po_id && (
                        <Link to={`/purchase-orders/${t.po_id}`} className="ml-1.5 font-semibold text-[var(--primary)] hover:underline">
                          [PO]
                        </Link>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">{t.entered_by || "-"}</Td>
                    {can("manager") && (
                      <Td className="whitespace-nowrap">
                        <div className="flex items-center gap-1">
                          {t.build_id ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setUndo(t)}
                              title="Remove entire 1-Click Build & restore all items"
                            >
                              Undo Build
                            </Button>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => setDel(t)} title="Delete transaction">
                              &times;
                            </Button>
                          )}
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--muted)]">
              <span>
                Showing {offset + 1}–{Math.min(offset + PAGE, data.total)} of {num(data.total)}
              </span>
              <div className="flex gap-2">
                <Button size="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                  Previous
                </Button>
                <Button size="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {adding && <TxForm open initialType={adding} onClose={() => setAdding(null)} />}
      <Confirm
        open={!!undo}
        danger
        title={`Undo the ${undo?.project || ""} build?`}
        confirmLabel="Undo Build"
        loading={undoBuild.isPending}
        onClose={() => setUndo(null)}
        onConfirm={() => undo?.build_id && undoBuild.mutate(undo.build_id)}
        body="This entry came from a 1-click build. Undoing removes every OUT entry of that build, for all its parts, and restores stock."
      />
      <Confirm
        open={!!del}
        danger
        title="Delete this transaction?"
        confirmLabel="Delete Transaction"
        loading={remove.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => del && remove.mutate(del.id)}
        body={
          del && (
            <>
              The {del.tx_type} of <b>{num(del.quantity)} {del.unit}</b> of <b>{del.item_code}</b> on {date(del.tx_date)} will be deleted and stock recalculated.
            </>
          )
        }
      />
    </>
  );
}

/**
 * The IN/OUT modal form used from Topbar, Dashboard, Inventory, Item, Scan, and Transactions.
 */
export function TxForm({ open, onClose, initialType = "OUT", initialItem = "" }: { open: boolean; onClose: () => void; initialType?: "IN" | "OUT"; initialItem?: string }) {
  const { can, user } = useAuth();
  const { data: items = [] } = useItems();
  const { data: vendors = [] } = useVendors();
  const { data: boms = [] } = useQuery({ queryKey: ["boms"], queryFn: () => api.get<Bom[]>("/boms") });
  const [f, setF] = useState({
    tx_type: initialType,
    item_code: initialItem,
    quantity: "1",
    tx_date: today(),
    project: "General",
    unit_price: "",
    party: "",
    purpose: "",
    allow_negative: false,
  });
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const item = items.find((i) => i.item_code === f.item_code);
  const save = useAction((body: typeof f) => api.post<Tx>("/transactions", { ...body, unit_price: body.unit_price === "" ? null : body.unit_price }), {
    ok: (t) => `${t.tx_type} ${num(t.quantity)} ${t.unit} of ${t.item_code} saved`,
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
      title={`Record Stock ${f.tx_type}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="txform" loading={save.isPending}>
            Save Transaction
          </Button>
        </>
      }
    >
      <form id="txform" onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Type *">
          <Select value={f.tx_type} onChange={(e) => set("tx_type")(e.target.value as "IN" | "OUT")}>
            <option value="IN">IN (Stock Received)</option>
            <option value="OUT">OUT (Stock Issued / Used)</option>
          </Select>
        </Field>
        <Field label="Date *">
          <Input type="date" value={f.tx_date} onChange={(e) => set("tx_date")(e.target.value)} required />
        </Field>
        <Field label="Item *" className="sm:col-span-2">
          <ItemPicker
            value={f.item_code}
            onChange={(c, it) => (set("item_code")(c), it && f.tx_type === "IN" && !f.unit_price && set("unit_price")(it.unit_price ? String(it.unit_price) : ""))}
            autoFocus={!initialItem}
          />
        </Field>
        <Field
          label={`Quantity${item ? ` (${item.unit})` : ""} *`}
          hint={
            item && (
              <>
                In stock: <b>{num(item.current_stock)}</b>
                {after !== null && (
                  <>
                    {" "}
                    → after: <b className={after < 0 ? "text-[var(--rose)]" : ""}>{num(after)}</b>
                  </>
                )}
              </>
            )
          }
        >
          <Input type="number" inputMode="decimal" step="any" min="0.01" value={f.quantity} onChange={(e) => set("quantity")(e.target.value)} required autoFocus={!!initialItem} />
        </Field>
        <Field label="CRPA / Project">
          <Select value={f.project} onChange={(e) => set("project")(e.target.value)}>
            <option value="">- None -</option>
            <option value="General">General</option>
            {boms.map((b) => (
              <option key={b.id} value={b.name}>
                {b.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Entered By">
          <Input value={user?.display_name ?? ""} disabled />
        </Field>
        <Field label={f.tx_type === "IN" ? "Received From" : "Issued To"}>
          <Input list="tx-parties" value={f.party} onChange={(e) => set("party")(e.target.value)} placeholder="Engineer, vendor, or source name" />
          <datalist id="tx-parties">{vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist>
        </Field>
        {f.tx_type === "IN" && (
          <Field label="Unit Price" hint="Updates item unit price" className="sm:col-span-2">
            <Input type="number" inputMode="decimal" step="any" min="0" value={f.unit_price} onChange={(e) => set("unit_price")(e.target.value)} />
          </Field>
        )}
        <Field label="Purpose / Remarks" className="sm:col-span-2">
          <Input value={f.purpose} onChange={(e) => set("purpose")(e.target.value)} placeholder="e.g. ASSBLY NR4 EXT WIRE" />
        </Field>
        {f.tx_type === "OUT" && can("manager") && (
          <div className="sm:col-span-2">
            <Checkbox label="Allow stock to go negative (correction)" checked={f.allow_negative} onChange={set("allow_negative")} />
          </div>
        )}
        <div className="sm:col-span-2">
          <ErrorBox error={save.error} />
        </div>
      </form>
    </Modal>
  );
}
