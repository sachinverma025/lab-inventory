import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, qs } from "../lib/api";
import type { AuditRow, Page } from "../lib/types";
import { dateTime, num } from "../lib/format";
import { Badge, Button, Card, Empty, ErrorBox, Input, PageHeader, Spinner, Table, Td, Th } from "../components/ui";

const PAGE = 100;

/** Who did what, when. Written in the same database transaction as the change itself, so it can't miss one. */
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
    <>
      <PageHeader title="Audit log" subtitle="Every change, with who made it" />
      <Card padded={false}>
        <div className="grid grid-cols-2 gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <Input placeholder="Search action or item / PO / BOM…" value={search} onChange={(e) => (setSearch(e.target.value), setOffset(0))} />
          <Input placeholder="Username" value={username} onChange={(e) => (setUsername(e.target.value), setOffset(0))} />
        </div>
        {isLoading ? <Spinner /> : error ? <div className="p-4"><ErrorBox error={error} /></div> : !data?.rows.length ? <Empty title="Nothing logged yet" /> : (
          <>
            <Table>
              <thead><tr><Th>When</Th><Th>User</Th><Th>Action</Th><Th>What</Th><Th>Details</Th></tr></thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.id}>
                    <Td className="whitespace-nowrap">{dateTime(r.at)}</Td>
                    <Td>{r.username || <span className="text-slate-400">system</span>}</Td>
                    <Td><Badge tone={r.action.includes("delete") || r.action.includes("restore") ? "red" : r.action.startsWith("auth") ? "gray" : "blue"}>{r.action}</Badge></Td>
                    <Td className="font-mono text-xs">{r.entity_key}</Td>
                    <Td className="max-w-[28rem] truncate text-xs text-slate-500" >
                      <span title={r.details ? JSON.stringify(r.details) : ""}>
                        {r.details ? Object.entries(r.details).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ") : ""}
                      </span>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="flex items-center justify-between border-t border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
              <span className="text-slate-500">{offset + 1}–{Math.min(offset + PAGE, data.total)} of {num(data.total)}</span>
              <div className="flex gap-2">
                <Button size="sm" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Previous</Button>
                <Button size="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>Next</Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
