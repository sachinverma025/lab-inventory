import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Printer } from "lucide-react";
import { api, qs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useItems, useVendors } from "../lib/hooks";
import type { PO } from "../lib/types";
import { cx, date, money, num, today } from "../lib/format";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, StatusBadge, Table, Tabs, Td, Th } from "../components/ui";
import { ItemPicker } from "../components/ItemPicker";

type Filter = "OPEN" | "DRAFT" | "RECEIVED" | "CANCELLED" | "";

export function PurchaseOrdersPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [status, setStatus] = useState<Filter>("OPEN");
  const [creating, setCreating] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ["pos", status], queryFn: () => api.get<PO[]>(`/purchase-orders${qs({ status })}`) });

  return (
    <>
      <Tabs
        value={status}
        onChange={setStatus}
        tabs={[
          { id: "OPEN", label: "Open" },
          { id: "DRAFT", label: "Drafts" },
          { id: "RECEIVED", label: "Received" },
          { id: "CANCELLED", label: "Cancelled" },
          { id: "", label: "All POs" },
        ]}
        right={
          can("manager") && (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              + New PO
            </Button>
          )
        }
      />

      <Card>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !data?.length ? (
          <Empty title="No purchase orders here">Create one above, or draft one from Shortage &amp; Buy in one click.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>PO Number</Th>
                <Th>Vendor</Th>
                <Th>Ordered</Th>
                <Th>Expected</Th>
                <Th className="text-right">Lines</Th>
                <Th className="text-right">Value</Th>
                <Th className="text-right">Received</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((po) => (
                <tr key={po.id} className="cursor-pointer hover:bg-[#2563eb]/[0.04]" onClick={() => navigate(`/purchase-orders/${po.id}`)}>
                  <Td className="font-mono font-bold text-[var(--primary)]">{po.po_number}</Td>
                  <Td>{po.vendor_name || <span className="text-[var(--muted)]">-</span>}</Td>
                  <Td className="whitespace-nowrap font-mono">{date(po.order_date)}</Td>
                  <Td className={cx("whitespace-nowrap font-mono", po.overdue && "font-bold text-[var(--rose)]")}>
                    {date(po.expected_date)}
                    {po.overdue && " · late"}
                  </Td>
                  <Td className="text-right">{po.line_count}</Td>
                  <Td className="text-right font-semibold">{money(po.total_value)}</Td>
                  <Td className="text-right">{money(po.received_value)}</Td>
                  <Td><StatusBadge status={po.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {creating && <POForm onClose={() => setCreating(false)} onSaved={(po) => navigate(`/purchase-orders/${po.id}`)} />}
    </>
  );
}

interface LineDraft {
  item_code: string;
  qty_ordered: string;
  unit_price: string;
}

function POForm({ po, onClose, onSaved }: { po?: PO; onClose: () => void; onSaved?: (po: PO) => void }) {
  const { data: vendors = [] } = useVendors();
  const { data: items = [] } = useItems();
  const [f, setF] = useState({
    vendor_id: po?.vendor_id ? String(po.vendor_id) : "",
    order_date: po?.order_date ?? today(),
    expected_date: po?.expected_date ?? "",
    notes: po?.notes ?? "",
    status: "ORDERED",
  });
  const [lines, setLines] = useState<LineDraft[]>(
    po ? po.lines.map((l) => ({ item_code: l.item_code, qty_ordered: String(l.qty_ordered), unit_price: String(l.unit_price) })) : [{ item_code: "", qty_ordered: "", unit_price: "" }],
  );
  const setLine = (i: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.qty_ordered) || 0) * (Number(l.unit_price) || 0), 0);

  const save = useAction(
    () => {
      const body = {
        vendor_id: f.vendor_id ? Number(f.vendor_id) : null,
        order_date: f.order_date || null,
        expected_date: f.expected_date || null,
        notes: f.notes,
        lines: lines.filter((l) => l.item_code).map((l) => ({ item_code: l.item_code, qty_ordered: l.qty_ordered, unit_price: l.unit_price === "" ? null : l.unit_price })),
      };
      return po ? api.put<PO>(`/purchase-orders/${po.id}`, body) : api.post<PO>("/purchase-orders", { ...body, status: f.status });
    },
    { ok: (p) => `${p.po_number} saved.`, onDone: (p) => (onClose(), onSaved?.(p)) },
  );

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={po ? `Edit ${po.po_number}` : "New Purchase Order"}
      footer={
        <>
          <span className="mr-auto self-center text-[13px]">
            Total <b>{money(total)}</b>
          </span>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>
            Save PO
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Vendor">
          <Select value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })}>
            <option value="">No vendor yet</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Order Date">
          <Input type="date" value={f.order_date} onChange={(e) => setF({ ...f, order_date: e.target.value })} />
        </Field>
        <Field label="Expected By">
          <Input type="date" value={f.expected_date} onChange={(e) => setF({ ...f, expected_date: e.target.value })} />
        </Field>
        {!po && (
          <Field label="Save As">
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
              <option value="ORDERED">Ordered (sent to vendor)</option>
              <option value="DRAFT">Draft (not sent yet)</option>
            </Select>
          </Field>
        )}
        <Field label="Notes" className={po ? "sm:col-span-3" : "sm:col-span-2"}>
          <Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
      </div>
      <div className="mt-4 space-y-2">
        <div className="text-[12px] font-semibold text-[var(--muted)]">PO Lines</div>
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-[1fr_5rem_6rem_2.2rem] items-center gap-2">
            <ItemPicker
              value={l.item_code}
              onChange={(code) => {
                const it = items.find((x) => x.item_code === code);
                setLine(i, { item_code: code, unit_price: l.unit_price || (it?.unit_price ? String(it.unit_price) : "") });
              }}
            />
            <Input type="number" step="any" min="0" placeholder="Qty" value={l.qty_ordered} onChange={(e) => setLine(i, { qty_ordered: e.target.value })} aria-label="Quantity" />
            <Input type="number" step="any" min="0" placeholder="Rate" value={l.unit_price} onChange={(e) => setLine(i, { unit_price: e.target.value })} aria-label="Unit price" />
            <Button size="sm" variant="outline" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} title="Remove line">
              &times;
            </Button>
          </div>
        ))}
        <Button size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, { item_code: "", qty_ordered: "", unit_price: "" }])}>
          + Add Line
        </Button>
      </div>
      <div className="mt-3"><ErrorBox error={save.error} /></div>
    </Modal>
  );
}

export function PurchaseOrderPage() {
  const { id = "" } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data: po, isLoading, error } = useQuery({ queryKey: ["po", id], queryFn: () => api.get<PO>(`/purchase-orders/${id}`) });
  const [receiving, setReceiving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<"cancel" | "delete" | null>(null);

  const order = useAction(() => api.post<PO>(`/purchase-orders/${id}/order`), { ok: "Marked as ordered." });
  const cancel = useAction(() => api.post<PO>(`/purchase-orders/${id}/cancel`), { ok: "PO cancelled.", onDone: () => setConfirm(null) });
  const remove = useAction(() => api.del(`/purchase-orders/${id}`), { ok: "PO deleted.", onDone: () => navigate("/purchase-orders") });

  if (isLoading) return <Spinner />;
  if (error || !po) return <ErrorBox error={error} />;
  const open = po.status === "ORDERED" || po.status === "PARTIAL";
  const untouched = po.lines.every((l) => l.qty_received === 0);

  return (
    <>
      <Card
        title={
          <span className="flex flex-wrap items-center gap-2 font-mono">
            {po.po_number} <StatusBadge status={po.status} />
            {po.overdue && <Badge tone="red">late</Badge>}
          </span>
        }
        subtitle={`${po.vendor_name || "No vendor"} · ordered ${date(po.order_date)}${po.expected_date ? ` · expected ${date(po.expected_date)}` : ""} · by ${po.created_by}`}
        actions={
          <div className="no-print flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => window.print()}>
              Print
            </Button>
            {can("manager") && untouched && po.status !== "CANCELLED" && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {can("manager") && po.status === "DRAFT" && (
              <Button size="sm" variant="primary" loading={order.isPending} onClick={() => order.mutate(undefined)}>
                Mark Ordered
              </Button>
            )}
            {can("manager") && (open || po.status === "DRAFT") && (
              <Button size="sm" variant="outline" className="text-[var(--rose)]" onClick={() => setConfirm("cancel")}>
                Cancel PO
              </Button>
            )}
            {can("manager") && untouched && (
              <Button size="sm" variant="outline" className="text-[var(--rose)]" onClick={() => setConfirm("delete")}>
                Delete
              </Button>
            )}
            {can("operator") && open && (
              <Button size="sm" variant="emerald" onClick={() => setReceiving(true)}>
                + Receive Stock
              </Button>
            )}
          </div>
        }
      >
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="text-right">Ordered</Th>
              <Th className="text-right">Received</Th>
              <Th className="text-right">Pending</Th>
              <Th className="text-right">Rate</Th>
              <Th className="text-right">Amount</Th>
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l) => (
              <tr key={l.id} className="hover:bg-[#2563eb]/[0.04]">
                <Td>
                  <Link to={`/items/${encodeURIComponent(l.item_code)}`} className="font-mono font-semibold text-[var(--primary)] hover:underline">
                    {l.item_code}
                  </Link>
                  <div>{l.item_name}</div>
                </Td>
                <Td className="text-right">
                  {num(l.qty_ordered)} <span className="text-[var(--muted)]">{l.unit}</span>
                </Td>
                <Td className="text-right">{num(l.qty_received)}</Td>
                <Td className="text-right font-bold">{l.qty_pending > 0 ? num(l.qty_pending) : <Badge tone="green">done</Badge>}</Td>
                <Td className="text-right">{money(l.unit_price)}</Td>
                <Td className="text-right">{money(l.line_total)}</Td>
              </tr>
            ))}
            <tr>
              <Td colSpan={5} className="text-right font-bold">
                Total
              </Td>
              <Td className="text-right font-extrabold">{money(po.total_value)}</Td>
            </tr>
          </tbody>
        </Table>

        {po.notes && (
          <div className="mt-3 rounded-[8px] bg-[var(--surface-2)] p-3 text-[13px]">
            <span className="font-semibold text-[var(--muted)]">Notes: </span>
            {po.notes}
          </div>
        )}
      </Card>

      {po.status !== "DRAFT" && po.status !== "CANCELLED" && (
        <p className="no-print mt-3 text-[12.5px] text-[var(--muted)]">
          Each receipt creates IN entries.{" "}
          <Link to="/transactions" className="font-semibold text-[var(--primary)] hover:underline">
            See them in Transactions
          </Link>{" "}
          (deleting one there puts the quantity back on this PO).
        </p>
      )}

      {receiving && <ReceiveDialog po={po} onClose={() => setReceiving(false)} />}
      {editing && <POForm po={po} onClose={() => setEditing(false)} />}
      <Confirm
        open={confirm === "cancel"}
        danger
        title={`Cancel ${po.po_number}?`}
        confirmLabel="Cancel PO"
        loading={cancel.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => cancel.mutate(undefined)}
        body="Pending quantities stop counting as “on order”. Anything already received stays in stock."
      />
      <Confirm
        open={confirm === "delete"}
        danger
        title={`Delete ${po.po_number}?`}
        confirmLabel="Delete PO"
        loading={remove.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => remove.mutate(undefined)}
        body="Nothing has been received on it, so no stock changes. The deletion is recorded in the audit log."
      />
    </>
  );
}

function ReceiveDialog({ po, onClose }: { po: PO; onClose: () => void }) {
  const pending = po.lines.filter((l) => l.qty_pending > 0);
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(pending.map((l) => [l.id, String(l.qty_pending)])));
  const [price, setPrice] = useState<Record<number, string>>(() => Object.fromEntries(pending.map((l) => [l.id, String(l.unit_price)])));
  const [received, setReceived] = useState(today());
  const lines = pending.filter((l) => Number(qty[l.id]) > 0);
  const save = useAction(
    () =>
      api.post<PO>(`/purchase-orders/${po.id}/receive`, {
        received_date: received,
        lines: lines.map((l) => ({ line_id: l.id, qty: qty[l.id], unit_price: price[l.id] === "" ? null : price[l.id] })),
      }),
    {
      ok: (p) => `Received. ${p.transactions_created ?? lines.length} IN entr${(p.transactions_created ?? lines.length) === 1 ? "y" : "ies"} added; ${p.po_number} is now ${p.status}.`,
      onDone: onClose,
    },
  );
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Receive Against ${po.po_number}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="emerald" disabled={!lines.length} loading={save.isPending} onClick={() => save.mutate(undefined)}>
            Receive {lines.length} Line{lines.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <Field label="Received On" className="mb-3 max-w-[12rem]">
        <Input type="date" value={received} onChange={(e) => setReceived(e.target.value)} />
      </Field>
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th className="text-right">Pending</Th>
            <Th className="text-right">Receiving Now</Th>
            <Th className="text-right">Rate</Th>
          </tr>
        </thead>
        <tbody>
          {pending.map((l) => (
            <tr key={l.id}>
              <Td>
                <span className="font-mono font-semibold">{l.item_code}</span>{" "}
                <span className="text-[var(--muted)]">{l.item_name}</span>
              </Td>
              <Td className="text-right">{num(l.qty_pending)}</Td>
              <Td className="text-right">
                <Input type="number" step="any" min="0" max={l.qty_pending} className="ml-auto w-24 text-right" value={qty[l.id]} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} />
              </Td>
              <Td className="text-right">
                <Input type="number" step="any" min="0" className="ml-auto w-24 text-right" value={price[l.id]} onChange={(e) => setPrice({ ...price, [l.id]: e.target.value })} />
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="mt-2 text-[12px] text-[var(--muted)]">
        Set a line to 0 to skip it. You can receive the rest later; the PO shows as PARTIAL until then.
      </p>
      <div className="mt-3"><ErrorBox error={save.error} /></div>
    </Modal>
  );
}
