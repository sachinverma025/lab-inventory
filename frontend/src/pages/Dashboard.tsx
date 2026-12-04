import { useState, type MouseEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../lib/toast";
import type { BomDetail, Dashboard } from "../lib/types";
import { date, money, num } from "../lib/format";
import { Button, Card, Empty, ErrorBox, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { TxForm } from "./Transactions";
import { BuildDialog, NewBom } from "./Boms";

export function DashboardPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();

  const [restock, setRestock] = useState<string | null>(null);
  const [creatingBom, setCreatingBom] = useState(false);
  const [buildTarget, setBuildTarget] = useState<BomDetail | null>(null);
  const [planEdits, setPlanEdits] = useState<Record<number, string>>({});

  // Refreshes every 30s so a dashboard left open on a lab screen stays current.
  const { data: d, isLoading, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.get<Dashboard>("/dashboard"),
    refetchInterval: 30_000,
  });

  const savePlanQty = async (bomId: number, bomName: string, rawVal: string) => {
    const qty = Math.max(0, Number(rawVal) || 0);
    try {
      await api.put(`/boms/${bomId}`, { planned_qty: qty });
      setPlanEdits((p) => {
        const next = { ...p };
        delete next[bomId];
        return next;
      });
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "auth-status" });
      toast(`${bomName} planned qty updated`);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update planned qty", "error");
    }
  };

  const openQuickBuild = async (bomId: number) => {
    try {
      const detail = await api.get<BomDetail>(`/boms/${bomId}`);
      setBuildTarget(detail);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to load BOM", "error");
    }
  };

  if (isLoading) return <Spinner />;
  if (error || !d) return <ErrorBox error={error} />;

  return (
    <>
      {d.registered_items === 0 && (
        <Card className="mb-4">
          <Empty title="No items yet">
            Add your first item, or bring in your existing data from Excel or the old app.
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              {can("manager") && (
                <Button variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => navigate("/items?new=1")}>
                  Add item
                </Button>
              )}
              <Button onClick={() => navigate("/data")}>Import data</Button>
            </div>
          </Empty>
        </Card>
      )}

      {/* KPI Grid (matches original 5 KPI cards + Stock Value & Open POs) */}
      <div className="mb-[18px] grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-7">
        <button
          type="button"
          onClick={() => navigate("/items")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Registered Items</div>
          <div className="mt-1 text-[24px] font-extrabold leading-tight text-[var(--text)] tabular-nums">{d.registered_items}</div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">{d.in_stock_items} In Stock</div>
        </button>

        <button
          type="button"
          onClick={() => navigate("/items?status=LOW STOCK")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Low Stock Alerts</div>
          <div className="mt-1 text-[24px] font-extrabold leading-tight text-[var(--amber)] tabular-nums">{d.low_stock_items}</div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">At or below Min Stock</div>
        </button>

        <button
          type="button"
          onClick={() => navigate("/items?status=OUT OF STOCK")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Out of Stock</div>
          <div className="mt-1 text-[24px] font-extrabold leading-tight text-[var(--rose)] tabular-nums">{d.out_of_stock_items}</div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">Immediate reorder needed</div>
        </button>

        <button
          type="button"
          onClick={() => navigate("/transactions")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Transactions</div>
          <div className="mt-1 text-[24px] font-extrabold leading-tight text-[var(--text)] tabular-nums">
            {d.total_in_tx} / {d.total_out_tx}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">IN / OUT entries</div>
        </button>

        <button
          type="button"
          onClick={() => navigate("/shortages")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Planned Shortage</div>
          <div className={`mt-1 text-[24px] font-extrabold leading-tight tabular-nums ${d.items_to_buy > 0 ? "text-[var(--rose)]" : "text-[var(--emerald)]"}`}>
            {d.items_to_buy}
          </div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">
            {d.items_to_buy > 0 ? `≈ ${money(d.shortage_cost)} to buy` : "Items needing restock"}
          </div>
        </button>

        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)]">
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Stock Value</div>
          <div className="mt-1 text-[20px] font-extrabold leading-tight text-[var(--primary)] tabular-nums">{money(d.total_stock_value)}</div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">Bought {money(d.total_purchase_value)}</div>
        </div>

        <button
          type="button"
          onClick={() => navigate("/purchase-orders")}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5 text-left shadow-[var(--shadow)] transition hover:border-[var(--primary)]"
        >
          <div className="text-[11.5px] font-semibold uppercase tracking-[0.4px] text-[var(--muted)]">Open POs</div>
          <div className="mt-1 text-[24px] font-extrabold leading-tight text-[var(--text)] tabular-nums">{d.open_pos}</div>
          <div className="mt-0.5 text-[11.5px] text-[var(--muted)]">Pending delivery</div>
        </button>
      </div>

      {/* CRPA / Product Build Status Cards */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="m-0 text-[15px] font-bold text-[var(--text)]">
          CRPA / Product Build Status &amp; 1-Click Production Deduct
        </h3>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-[12px] text-[var(--muted)]">
            Change Planned Qty for shortages, or click &quot;Build &amp; Deduct&quot;
          </span>
          {can("manager") && (
            <Button size="sm" variant="primary" onClick={() => setCreatingBom(true)}>
              + New BOM / Product
            </Button>
          )}
        </div>
      </div>

      {d.crpa_status.length ? (
        <div className="mb-[18px] grid grid-cols-1 gap-[14px] lg:grid-cols-3">
          {d.crpa_status.map((c) => {
            const draftVal = planEdits[c.id] ?? String(c.planned_qty);
            return (
              <div
                key={c.id}
                className="flex flex-col gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-[15px] shadow-[var(--shadow)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[17px] font-extrabold text-[var(--text)]">{c.name} CRPA</div>
                  <StatusBadge status={c.status} />
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-[8px] bg-[var(--surface-2)] p-2.5 text-center">
                  <div>
                    <div className="text-[18px] font-extrabold tabular-nums">{c.total_bom_items}</div>
                    <div className="text-[11px] text-[var(--muted)]">BOM Items</div>
                  </div>
                  <div>
                    <div className="text-[18px] font-extrabold tabular-nums">{num(c.max_buildable)}</div>
                    <div className="text-[11px] text-[var(--muted)]">Max Buildable</div>
                  </div>
                  <div>
                    <div
                      className="text-[18px] font-extrabold tabular-nums"
                      style={{ color: c.items_short > 0 ? "var(--rose)" : "var(--emerald)" }}
                    >
                      {c.items_short}
                    </div>
                    <div className="text-[11px] text-[var(--muted)]">Items Short</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-[12px] text-[var(--muted)]">
                    Plan Qty:
                    {can("manager") ? (
                      <input
                        type="number"
                        min={0}
                        value={draftVal}
                        onChange={(e) => setPlanEdits((p) => ({ ...p, [c.id]: e.target.value }))}
                        onBlur={(e) => {
                          if (Number(e.target.value) !== c.planned_qty) savePlanQty(c.id, c.name, e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-[72px] rounded-[7px] border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[13px] font-semibold text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                      />
                    ) : (
                      <strong className="text-[var(--text)]">{num(c.planned_qty)}</strong>
                    )}
                  </label>

                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => navigate(`/boms?bom=${encodeURIComponent(c.name)}`)}>
                      View BOM
                    </Button>
                    {can("operator") && (
                      <Button size="sm" variant="primary" disabled={!c.total_bom_items} onClick={() => openQuickBuild(c.id)}>
                        Build &amp; Deduct
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card className="mb-[18px]">
          <Empty title="No BOMs yet">Create a CRPA / product BOM to see build readiness and 1-click production deduct.</Empty>
        </Card>
      )}

      {/* Bottom 2-Column Grid: Stock Alerts + Recent Transactions */}
      <div className="grid grid-cols-1 gap-[14px] lg:grid-cols-2">
        <Card
          title="Stock Alerts (Out / Low Stock)"
          actions={
            <Button size="sm" variant="outline" onClick={() => navigate("/items?status=ALERTS")}>
              Open Inventory
            </Button>
          }
        >
          {d.alerts.length ? (
            <Table className="max-h-[320px] overflow-auto">
              <thead>
                <tr>
                  <Th>Code</Th>
                  <Th>Item Name</Th>
                  <Th className="text-right">Stock</Th>
                  <Th className="text-right">Min</Th>
                  <Th>Status</Th>
                  {can("operator") && <Th>Action</Th>}
                </tr>
              </thead>
              <tbody>
                {d.alerts.map((a) => (
                  <tr
                    key={a.item_code}
                    className="cursor-pointer hover:bg-[#2563eb]/[0.04]"
                    onClick={() => navigate(`/items/${encodeURIComponent(a.item_code)}`)}
                  >
                    <Td className="whitespace-nowrap font-mono font-semibold text-[var(--primary)]">{a.item_code}</Td>
                    <Td className="max-w-[14rem] truncate">{a.item_name}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <strong>{num(a.current_stock)}</strong> {a.unit}
                    </Td>
                    <Td className="text-right">{a.min_stock == null ? "-" : num(a.min_stock)}</Td>
                    <Td>
                      <div className="flex flex-wrap items-center gap-1">
                        <StatusBadge status={a.stock_status} />
                        {a.on_order > 0 && (
                          <span className="rounded-full bg-[#2563eb]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#2563eb]">
                            +{num(a.on_order)} PO
                          </span>
                        )}
                      </div>
                    </Td>
                    {can("operator") && (
                      <Td onClick={(e: MouseEvent) => e.stopPropagation()}>
                        <Button size="sm" variant="emerald" onClick={() => setRestock(a.item_code)}>
                          +IN
                        </Button>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="All good">Nothing is below its minimum stock.</Empty>
          )}
        </Card>

        <Card
          title="Recent Transactions"
          actions={
            <Button size="sm" variant="outline" onClick={() => navigate("/transactions")}>
              All Ledger
            </Button>
          }
        >
          {d.recent_transactions.length ? (
            <Table className="max-h-[320px] overflow-auto">
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Type</Th>
                  <Th>Code</Th>
                  <Th>Item</Th>
                  <Th className="text-right">Qty</Th>
                  <Th>CRPA / By</Th>
                </tr>
              </thead>
              <tbody>
                {d.recent_transactions.map((t) => (
                  <tr
                    key={t.id}
                    className="cursor-pointer hover:bg-[#2563eb]/[0.04]"
                    onClick={() => navigate(`/items/${encodeURIComponent(t.item_code)}`)}
                  >
                    <Td className="whitespace-nowrap font-mono">{date(t.tx_date)}</Td>
                    <Td><StatusBadge status={t.tx_type} /></Td>
                    <Td className="whitespace-nowrap font-mono font-semibold text-[var(--primary)]">{t.item_code}</Td>
                    <Td className="max-w-[13rem] truncate">{t.item_name}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <strong>{num(t.quantity)}</strong> {t.unit}
                    </Td>
                    <Td className="max-w-[12rem] truncate text-[var(--muted)]">
                      {t.project || t.crpa || "-"} {t.entered_by ? `· ${t.entered_by}` : ""}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No entries yet" />
          )}
        </Card>
      </div>

      {restock && <TxForm open initialType="IN" initialItem={restock} onClose={() => setRestock(null)} />}
      {buildTarget && <BuildDialog bom={buildTarget} onClose={() => setBuildTarget(null)} />}
      {creatingBom && (
        <NewBom
          boms={d.crpa_status}
          onClose={() => setCreatingBom(false)}
          onCreated={(b) => navigate(`/boms?bom=${encodeURIComponent(b.name)}`)}
        />
      )}
    </>
  );
}
