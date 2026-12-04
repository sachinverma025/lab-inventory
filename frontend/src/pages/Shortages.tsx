import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { api, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useItems, useVendors } from "../lib/hooks";
import type { PO, Shortage } from "../lib/types";
import { money, num } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { TxForm } from "./Transactions";

/**
 * Shortage & Purchase List:
 *  - Card 1: Planned build + min-stock shortages (with PO-aware "Still to order" and 1-click Draft PO)
 *  - Card 2: General Lab Reorder Suggestions (all Low / Out of Stock items)
 */
export function ShortagesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data, isLoading, error } = useQuery({ queryKey: ["shortages"], queryFn: () => api.get<Shortage[]>("/shortages") });
  const { data: items = [] } = useItems();
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [creating, setCreating] = useState(false);
  const [restock, setRestock] = useState<string | null>(null);

  const lowAlerts = useMemo(() => items.filter((x) => x.stock_status !== "IN STOCK"), [items]);
  const orderable = useMemo(() => (data ?? []).filter((s) => s.still_to_order > 0), [data]);
  const selected = picked ?? new Set(orderable.map((s) => s.item_code));

  const toggle = (code: string) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setPicked(next);
  };
  const totalEst = (data ?? []).reduce((acc, x) => acc + Number(x.est_cost || 0), 0);

  return (
    <>
      <Card
        className="mb-4"
        title="Planned Build & Minimum Stock Shortages"
        subtitle="Combined shortages across planned BOM builds and minimum stock thresholds (open POs subtracted)"
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => download("/export/csv/shortages")}>
              &#8681; Export CSV
            </Button>
            {can("manager") && (
              <Button size="sm" variant="primary" disabled={!selected.size} onClick={() => setCreating(true)}>
                + Draft PO ({selected.size})
              </Button>
            )}
          </>
        }
      >
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !data?.length ? (
          <Empty title="No shortages for current planned build quantities">
            Set Planned Qty on <strong>Dashboard</strong> or <strong>CRPA BOM &amp; Build</strong> to see required purchases.
          </Empty>
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  {can("manager") && <Th />}
                  <Th>Sr</Th>
                  <Th>Code</Th>
                  <Th>Item Name</Th>
                  <Th>Why</Th>
                  <Th>Unit</Th>
                  <Th className="text-right">Stock</Th>
                  <Th className="text-right">Min</Th>
                  <Th className="text-right">Required</Th>
                  <Th className="text-right">To Buy</Th>
                  <Th className="text-right">On Order</Th>
                  <Th className="text-right">Still to Order</Th>
                  <Th>Used In</Th>
                  <Th className="text-right">Est Cost</Th>
                </tr>
              </thead>
              <tbody>
                {data.map((s) => (
                  <tr key={s.item_code} className="hover:bg-[#2563eb]/[0.04]">
                    {can("manager") && (
                      <Td className="w-8">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          disabled={s.still_to_order <= 0}
                          checked={selected.has(s.item_code)}
                          onChange={() => toggle(s.item_code)}
                          aria-label={`Select ${s.item_code}`}
                        />
                      </Td>
                    )}
                    <Td>{s.sr}</Td>
                    <Td className="whitespace-nowrap font-mono font-semibold">
                      <Link to={`/items/${encodeURIComponent(s.item_code)}`} className="text-[var(--primary)] hover:underline">
                        {s.item_code}
                      </Link>
                    </Td>
                    <Td>{s.item_name}</Td>
                    <Td className="text-[11.5px] text-[var(--muted)]">{s.reason}</Td>
                    <Td>{s.unit}</Td>
                    <Td className="text-right">{num(s.current_stock)}</Td>
                    <Td className="text-right text-[var(--muted)]">{num(s.min_stock)}</Td>
                    <Td className="text-right">{num(s.total_required)}</Td>
                    <Td className="text-right font-extrabold text-[var(--rose)]">{num(s.to_buy)}</Td>
                    <Td className="text-right">{s.on_order > 0 ? <Badge tone="blue">{num(s.on_order)}</Badge> : "-"}</Td>
                    <Td className="text-right font-bold">
                      {s.still_to_order > 0 ? num(s.still_to_order) : <Badge tone="green">covered</Badge>}
                    </Td>
                    <Td>{s.used_in}</Td>
                    <Td className="text-right">{money(s.est_cost)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="mt-2.5 text-right text-[13px] font-bold">Total Estimated Cost: {money(totalEst)}</div>
          </>
        )}
      </Card>

      <Card
        title={`General Lab Reorder Suggestions (${lowAlerts.length} Low / Out of Stock)`}
        subtitle="Items currently below Minimum Stock or Out of Stock regardless of build plan"
      >
        {!lowAlerts.length ? (
          <Empty title="All items are in stock" />
        ) : (
          <Table className="max-h-[360px] overflow-auto">
            <thead>
              <tr>
                <Th>Code</Th>
                <Th>Item Name</Th>
                <Th>Status</Th>
                <Th className="text-right">Current</Th>
                <Th className="text-right">Min Stock</Th>
                <Th className="text-right">Suggested Order</Th>
                <Th>Used In</Th>
                {can("operator") && <Th>Action</Th>}
              </tr>
            </thead>
            <tbody>
              {lowAlerts.map((x) => {
                const sugg = Math.max((x.min_stock ?? 5) - x.current_stock, 1);
                return (
                  <tr key={x.item_code} className="hover:bg-[#2563eb]/[0.04]">
                    <Td className="whitespace-nowrap font-mono font-semibold">
                      <Link to={`/items/${encodeURIComponent(x.item_code)}`} className="text-[var(--primary)] hover:underline">
                        {x.item_code}
                      </Link>
                    </Td>
                    <Td>{x.item_name}</Td>
                    <Td><StatusBadge status={x.stock_status} /></Td>
                    <Td className="text-right">
                      {num(x.current_stock)} {x.unit}
                    </Td>
                    <Td className="text-right">{x.min_stock == null ? "-" : num(x.min_stock)}</Td>
                    <Td className="text-right font-bold">{num(sugg)}</Td>
                    <Td>{x.used_in || "-"}</Td>
                    {can("operator") && (
                      <Td>
                        <Button size="sm" variant="emerald" onClick={() => setRestock(x.item_code)}>
                          +IN
                        </Button>
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {creating && <FromShortages codes={[...selected]} onClose={() => setCreating(false)} onDone={(po) => navigate(`/purchase-orders/${po.id}`)} />}
      {restock && <TxForm open initialType="IN" initialItem={restock} onClose={() => setRestock(null)} />}
    </>
  );
}

function FromShortages({ codes, onClose, onDone }: { codes: string[]; onClose: () => void; onDone: (po: PO) => void }) {
  const { data: vendors = [] } = useVendors();
  const [f, setF] = useState({ vendor_id: "", expected_date: "", notes: "" });
  const save = useAction(
    () =>
      api.post<PO>("/purchase-orders/from-shortages", {
        item_codes: codes,
        vendor_id: f.vendor_id ? Number(f.vendor_id) : null,
        expected_date: f.expected_date || null,
        notes: f.notes,
      }),
    { ok: (po) => `Draft ${po.po_number} created. Review it, then mark it ordered.`, onDone: (po) => (onClose(), onDone(po)) },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Draft a PO for ${codes.length} item${codes.length === 1 ? "" : "s"}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>
            Create Draft PO
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-[13px] text-[var(--muted)]">
          Each line gets the &quot;still to order&quot; quantity and the item&apos;s last price. Saved as a draft.
        </p>
        <Field label="Vendor (optional)">
          <Select value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })}>
            <option value="">Decide later</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Expected by">
          <Input type="date" value={f.expected_date} onChange={(e) => setF({ ...f, expected_date: e.target.value })} />
        </Field>
        <Field label="Notes">
          <Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
