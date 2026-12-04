import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, qs } from "../lib/api";
import type { AuditRow, Page } from "../lib/types";
import { dateTime, num } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBox, Input, Spinner, Table, Td, Th } from "../components/ui";

const PAGE = 100;

export function AuditPage() {
  const [search, setSearch] = useState("");
  const [username, setUsername] = useState("");
  const [offset, setOffset] = useState(0);
  const { data, isLoading, error } = useQuery({
    queryKey: ["audit", search, username, offset],
    queryFn: () => api.get<Page<AuditRow>>(`/audit${qs({ search, username, limit: PAGE, offset })}`),
    placeholderData: (p) => p,
  });

  return (
    <Card title="Audit Log" subtitle="Every change recorded inside the same database transaction">
      <div className="mb-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <Input placeholder="Search action or item / PO / BOM…" value={search} onChange={(e) => (setSearch(e.target.value), setOffset(0))} />
        <Input placeholder="Filter by username…" value={username} onChange={(e) => (setUsername(e.target.value), setOffset(0))} />
      </div>

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox error={error} />
      ) : !data?.rows.length ? (
        <Empty title="Nothing logged yet" />
      ) : (
        <>
          <Table className="max-h-[calc(100vh-250px)] overflow-auto">
            <thead>
              <tr>
                <Th>When</Th>
                <Th>User</Th>
                <Th>Action</Th>
                <Th>Target</Th>
                <Th>Details</Th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="hover:bg-[#2563eb]/[0.04]">
                  <Td className="whitespace-nowrap font-mono">{dateTime(r.at)}</Td>
                  <Td>{r.username || <span className="text-[var(--muted)]">system</span>}</Td>
                  <Td>
                    <Badge tone={r.action.includes("delete") || r.action.includes("restore") ? "red" : r.action.startsWith("auth") ? "gray" : "blue"}>
                      {r.action}
                    </Badge>
                  </Td>
                  <Td className="font-mono font-semibold">{r.entity_key}</Td>
                  <Td className="max-w-[28rem] truncate text-[12px] text-[var(--muted)]">
                    <span title={r.details ? JSON.stringify(r.details) : ""}>
                      {r.details ? Object.entries(r.details).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ") : ""}
                    </span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>

          <div className="mt-3 flex items-center justify-between text-[12.5px] text-[var(--muted)]">
            <span>
              {offset + 1}–{Math.min(offset + PAGE, data.total)} of {num(data.total)}
            </span>
            <div className="flex gap-2">
              <Button size="sm" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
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
  );
}
