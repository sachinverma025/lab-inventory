import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { ArrowDownToLine, ArrowUpFromLine, Plus } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Dashboard } from "../lib/types";
import { date, money, num } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBox, PageHeader, Spinner, Stat, StatusBadge, Table, Td, Th } from "../components/ui";
import { TxForm } from "./Transactions";

export function DashboardPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [entry, setEntry] = useState<"IN" | "OUT" | null>(null);
  const [restock, setRestock] = useState<string | null>(null); // item code for the +IN shortcut on alerts
  // Refreshes every 30s so a dashboard left open on a lab screen stays current.
  const { data: d, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: () => api.get<Dashboard>("/dashboard"), refetchInterval: 30_000 });

  if (isLoading) return <Spinner />;
  if (error || !d) return <ErrorBox error={error} />;

  return (
    <>
      <PageHeader
        title={d.lab_name}
        subtitle="Live stock, build readiness and what to buy next"
        actions={
          can("operator") && (
            <>
              <Button icon={<ArrowDownToLine className="h-4 w-4" />} onClick={() => setEntry("IN")}>
                Receive (IN)
              </Button>
              <Button variant="primary" icon={<ArrowUpFromLine className="h-4 w-4" />} onClick={() => setEntry("OUT")}>
                Issue (OUT)
              </Button>
            </>
          )
        }
      />

      {d.registered_items === 0 && (
        <Card className="mb-5">
          <Empty title="No items yet">
            Add your first item, or bring in your existing data from Excel or the old app.
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              {can("manager") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => navigate("/items?new=1")}>Add item</Button>}
              <Button onClick={() => navigate("/data")}>Import data</Button>
            </div>
          </Empty>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Items" value={num(d.registered_items)} sub={`${num(d.in_stock_items)} in stock`} onClick={() => navigate("/items")} />
        <Stat label="Low stock" value={num(d.low_stock_items)} tone={d.low_stock_items ? "warn" : "good"} onClick={() => navigate("/items?status=LOW STOCK")} />
        <Stat label="Out of stock" value={num(d.out_of_stock_items)} tone={d.out_of_stock_items ? "bad" : "good"} onClick={() => navigate("/items?status=OUT OF STOCK")} />
        <Stat label="Stock value" value={money(d.total_stock_value)} tone="info" sub={`Bought so far ${money(d.total_purchase_value)}`} />
        <Stat label="Items to buy" value={num(d.items_to_buy)} tone={d.items_to_buy ? "bad" : "good"} sub={d.items_to_buy ? `≈ ${money(d.shortage_cost)} for the plan` : "Plan fully covered"} onClick={() => navigate("/shortages")} />
        <Stat label="Open POs" value={num(d.open_pos)} onClick={() => navigate("/purchase-orders")} />
        <Stat label="IN entries" value={num(d.total_in_tx)} />
        <Stat label="OUT entries" value={num(d.total_out_tx)} />
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Build readiness" actions={<Link to="/boms" className="text-sm text-brand-600 hover:underline">All BOMs</Link>} padded={false}>
          {d.crpa_status.length ? (
            <Table>
              <thead>
                <tr><Th>BOM</Th><Th className="text-right">Planned</Th><Th className="text-right">Can build</Th><Th className="text-right">Short items</Th><Th>Status</Th></tr>
              </thead>
              <tbody>
                {d.crpa_status.map((b) => (
                  <tr key={b.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => navigate(`/boms/${b.id}`)}>
                    <Td className="font-medium">{b.name}</Td>
                    <Td className="text-right">{num(b.planned_qty)}</Td>
                    <Td className="text-right font-semibold">{num(b.max_buildable)}</Td>
                    <Td className="text-right">{b.items_short ? <span className="text-red-600">{b.items_short}</span> : 0}</Td>
                    <Td><StatusBadge status={b.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No BOMs yet">Create a BOM (bill of materials) to see how many units you can build.</Empty>
          )}
        </Card>

        <Card title={`Stock alerts (${d.alerts.length})`} actions={<Link to="/shortages" className="text-sm text-brand-600 hover:underline">Shortage list</Link>} padded={false}>
          {d.alerts.length ? (
            <div className="max-h-80 overflow-y-auto">
              <Table>
                <thead>
                  <tr><Th>Item</Th><Th className="text-right">Stock</Th><Th className="text-right">Min</Th><Th>Status</Th>{can("operator") && <Th />}</tr>
                </thead>
                <tbody>
                  {d.alerts.map((a) => (
                    <tr key={a.item_code} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => navigate(`/items/${encodeURIComponent(a.item_code)}`)}>
                      <Td>
                        <div className="font-mono text-xs text-brand-600">{a.item_code}</div>
                        <div className="max-w-[16rem] truncate">{a.item_name}</div>
                      </Td>
                      <Td className="text-right">{num(a.current_stock)} {a.unit}</Td>
                      <Td className="text-right">{num(a.min_stock)}</Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          <StatusBadge status={a.stock_status} />
                          {a.on_order > 0 && <Badge tone="blue">{num(a.on_order)} on order</Badge>}
                        </div>
                      </Td>
                      {can("operator") && (
                        <Td className="text-right">
                          <Button size="sm" variant="secondary" onClick={(e) => (e.stopPropagation(), setRestock(a.item_code))}>+IN</Button>
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          ) : (
            <Empty title="All good">Nothing is below its minimum stock.</Empty>
          )}
        </Card>
      </div>

      <Card className="mt-5" title="Recent entries" actions={<Link to="/transactions" className="text-sm text-brand-600 hover:underline">All transactions</Link>} padded={false}>
        {d.recent_transactions.length ? (
          <Table>
            <thead>
              <tr><Th>Date</Th><Th>Type</Th><Th>Item</Th><Th className="text-right">Qty</Th><Th>Project</Th><Th>Purpose</Th><Th>By</Th></tr>
            </thead>
            <tbody>
              {d.recent_transactions.map((t) => (
                <tr key={t.id}>
                  <Td className="whitespace-nowrap">{date(t.tx_date)}</Td>
                  <Td><StatusBadge status={t.tx_type} /></Td>
                  <Td>
                    <Link to={`/items/${encodeURIComponent(t.item_code)}`} className="font-mono text-xs text-brand-600 hover:underline">{t.item_code}</Link>
                    <div className="max-w-[14rem] truncate text-xs text-slate-500">{t.item_name}</div>
                  </Td>
                  <Td className="text-right">{num(t.quantity)}</Td>
                  <Td>{t.project}</Td>
                  <Td className="max-w-[16rem] truncate">{t.purpose}</Td>
                  <Td className="whitespace-nowrap">{t.entered_by}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty title="No entries yet" />
        )}
      </Card>

      {entry && <TxForm open initialType={entry} onClose={() => setEntry(null)} />}
      {restock && <TxForm open initialType="IN" initialItem={restock} onClose={() => setRestock(null)} />}
    </>
  );
}
