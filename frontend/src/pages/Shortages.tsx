import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useItems } from "../lib/hooks";
import type { Shortage } from "../lib/types";
import { num } from "../lib/format";
import { Button, Card, Empty, ErrorBox, Spinner, StatusBadge, Table, Td, Th } from "../components/ui";
import { TxForm } from "./Transactions";

/**
 * Shortage List:
 *  - Card 1: Planned BOM build + minimum-stock shortages
 *  - Card 2: Low / Out of Stock items below Minimum Stock
 */
export function ShortagesPage() {
  const { can } = useAuth();
  const { data, isLoading, error } = useQuery({ queryKey: ["shortages"], queryFn: () => api.get<Shortage[]>("/shortages") });
  const { data: items = [] } = useItems();
  const [restock, setRestock] = useState<string | null>(null);

  const lowAlerts = useMemo(() => items.filter((x) => x.stock_status !== "IN STOCK"), [items]);

  return (
    <>
      <Card
        className="mb-4"
        title="Shortage List"
        subtitle="Combined shortages across planned BOM builds and minimum stock thresholds"
        actions={
          <Button size="sm" variant="outline" onClick={() => download("/export/csv/shortages")}>
            &#8681; Export CSV
          </Button>
        }
      >
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !data?.length ? (
          <Empty title="No shortages for current planned build quantities">
            Set Planned Qty on <strong>Dashboard</strong> or <strong>BOM &amp; Build</strong> to calculate build shortages.
          </Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Sr</Th>
                <Th>Code</Th>
                <Th>Item Name</Th>
                <Th>Why</Th>
                <Th>Unit</Th>
                <Th className="text-right">Stock</Th>
                <Th className="text-right">Min</Th>
                <Th className="text-right">Required</Th>
                <Th className="text-right">Shortage</Th>
                <Th>Used In</Th>
              </tr>
            </thead>
            <tbody>
              {data.map((s) => (
                <tr key={s.item_code} className="hover:bg-[#2563eb]/[0.04]">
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
                  <Td>{s.used_in}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card
        title={`Low / Out of Stock Items (${lowAlerts.length})`}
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
                <Th className="text-right">Deficit</Th>
                <Th>Used In</Th>
                {can("operator") && <Th>Action</Th>}
              </tr>
            </thead>
            <tbody>
              {lowAlerts.map((x) => {
                const deficit = Math.max((x.min_stock ?? 5) - x.current_stock, 1);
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
                    <Td className="text-right font-bold">{num(deficit)}</Td>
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

      {restock && <TxForm open initialType="IN" initialItem={restock} onClose={() => setRestock(null)} />}
    </>
  );
}
