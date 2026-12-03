import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Download, ShoppingCart } from "lucide-react";
import { api, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useVendors } from "../lib/hooks";
import type { PO, Shortage } from "../lib/types";
import { money, num } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Table, Td, Th } from "../components/ui";

/**
 * What to buy so every BOM's planned quantity can be built.
 * "Still to order" subtracts what's already on open purchase orders, so you never order twice.
 */
export function ShortagesPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { data, isLoading, error } = useQuery({ queryKey: ["shortages"], queryFn: () => api.get<Shortage[]>("/shortages") });
  const [picked, setPicked] = useState<Set<string> | null>(null); // null = everything still to order
  const [creating, setCreating] = useState(false);

  const orderable = useMemo(() => (data ?? []).filter((s) => s.still_to_order > 0), [data]);
  const selected = picked ?? new Set(orderable.map((s) => s.item_code));
  const toggle = (code: string) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    setPicked(next);
  };
  const total = (data ?? []).reduce((s, x) => s + x.est_cost, 0);

  return (
    <>
      <PageHeader
        title="Shortage list"
        subtitle={data?.length ? `${data.length} items short for the build plan · about ${money(total)} to buy` : "Parts needed for the planned builds"}
        actions={
          <>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/csv/shortages")}>CSV</Button>
            {can("manager") && (
              <Button variant="primary" icon={<ShoppingCart className="h-4 w-4" />} disabled={!selected.size} onClick={() => setCreating(true)}>
                Draft PO ({selected.size})
              </Button>
            )}
          </>
        }
      />
      <Card padded={false}>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <div className="p-4"><ErrorBox error={error} /></div>
        ) : !data?.length ? (
          <Empty title="Nothing to buy">Stock covers every planned build and every item's minimum level.</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                {can("manager") && <Th />}
                <Th>Item</Th><Th>Why</Th><Th className="text-right">Stock</Th><Th className="text-right">Min</Th><Th className="text-right">Needed</Th><Th className="text-right">To buy</Th>
                <Th className="text-right">On order</Th><Th className="text-right">Still to order</Th><Th className="text-right">Est. cost</Th><Th>Location</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.item_code} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  {can("manager") && (
                    <Td className="w-8">
                      <input type="checkbox" className="h-4 w-4" disabled={s.still_to_order <= 0} checked={selected.has(s.item_code)} onChange={() => toggle(s.item_code)} aria-label={`Select ${s.item_code}`} />
                    </Td>
                  )}
                  <Td>
                    <Link to={`/items/${encodeURIComponent(s.item_code)}`} className="font-mono text-xs text-brand-600 hover:underline">{s.item_code}</Link>
                    <div className="max-w-[16rem] truncate">{s.item_name}</div>
                  </Td>
                  <Td className="text-xs">
                    <div>{s.reason}</div>
                    {s.used_in !== "-" && <div className="max-w-[10rem] truncate text-slate-500">{s.used_in}</div>}
                  </Td>
                  <Td className="text-right">{num(s.current_stock)}</Td>
                  <Td className="text-right text-slate-500">{num(s.min_stock)}</Td>
                  <Td className="text-right">{num(s.total_required)}</Td>
                  <Td className="text-right font-semibold text-red-600" >
                    <span title={`Planned builds need ${num(s.total_required)}, plus the minimum ${num(s.min_stock)} left over, minus ${num(s.current_stock)} in stock`}>{num(s.to_buy)}</span>
                  </Td>
                  <Td className="text-right">{s.on_order > 0 ? <Badge tone="blue">{num(s.on_order)}</Badge> : "—"}</Td>
                  <Td className="text-right font-bold">{s.still_to_order > 0 ? num(s.still_to_order) : <Badge tone="green">covered</Badge>}</Td>
                  <Td className="text-right">{money(s.est_cost)}</Td>
                  <Td>{s.lab_location}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {creating && <FromShortages codes={[...selected]} onClose={() => setCreating(false)} onDone={(po) => navigate(`/purchase-orders/${po.id}`)} />}
    </>
  );
}

function FromShortages({ codes, onClose, onDone }: { codes: string[]; onClose: () => void; onDone: (po: PO) => void }) {
  const { data: vendors = [] } = useVendors();
  const [f, setF] = useState({ vendor_id: "", expected_date: "", notes: "" });
  const save = useAction(
    () => api.post<PO>("/purchase-orders/from-shortages", { item_codes: codes, vendor_id: f.vendor_id ? Number(f.vendor_id) : null, expected_date: f.expected_date || null, notes: f.notes }),
    { ok: (po) => `Draft ${po.po_number} created. Review it, then mark it ordered.`, onDone: (po) => (onClose(), onDone(po)) },
  );
  return (
    <Modal open onClose={onClose} title={`Draft a PO for ${codes.length} item${codes.length === 1 ? "" : "s"}`} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={() => save.mutate(undefined)}>Create draft</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">Each line gets the “still to order” quantity and the item's last price. It's saved as a draft: nothing is sent to anyone.</p>
        <Field label="Vendor (optional)">
          <Select value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })}>
            <option value="">Decide later</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
        </Field>
        <Field label="Expected by"><Input type="date" value={f.expected_date} onChange={(e) => setF({ ...f, expected_date: e.target.value })} /></Field>
        <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  );
}
