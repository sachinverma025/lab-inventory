import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { SessionInfo } from "../lib/types";
import { dateTime } from "../lib/format";
import { Badge, Button, Card, ErrorBox, Field, Input, PageHeader, Table, Td, Th } from "../components/ui";

export function ProfilePage() {
  const { user, refresh } = useAuth();
  const [p, setP] = useState({ full_name: user?.full_name ?? "", email: user?.email ?? "" });
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" });
  const [pwError, setPwError] = useState<Error | null>(null);
  const { data: sessions } = useQuery({ queryKey: ["sessions"], queryFn: () => api.get<SessionInfo[]>("/me/sessions") });

  const saveProfile = useAction(() => api.patch("/me", p), { ok: "Profile saved.", onDone: () => refresh() });
  const savePw = useAction(() => api.post("/me/password", { current_password: pw.current_password, new_password: pw.new_password }), {
    ok: "Password changed. Other devices were signed out.",
    onDone: () => setPw({ current_password: "", new_password: "", confirm: "" }),
  });
  const revoke = useAction((id: number) => api.del(`/me/sessions/${id}`), { ok: "Signed that device out." });

  return (
    <>
      <PageHeader title="My profile" subtitle={<>@{user?.username} · <span className="capitalize">{user?.role}</span></>} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Details">
          <form onSubmit={(e) => (e.preventDefault(), saveProfile.mutate(undefined))} className="space-y-3">
            <Field label="Full name" hint="Shown on every entry you make"><Input value={p.full_name} onChange={(e) => setP({ ...p, full_name: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} /></Field>
            <ErrorBox error={saveProfile.error} />
            <Button type="submit" variant="primary" loading={saveProfile.isPending}>Save</Button>
          </form>
        </Card>
        <Card title="Change password">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pw.new_password !== pw.confirm) return setPwError(new Error("The two new passwords don't match."));
              setPwError(null);
              savePw.mutate(undefined);
            }}
            className="space-y-3"
          >
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required /></Field>
            <Field label="New password" hint="At least 8 characters, mixing letters and numbers or symbols"><Input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required /></Field>
            <Field label="Confirm new password"><Input type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required /></Field>
            <ErrorBox error={pwError || savePw.error} />
            <Button type="submit" variant="primary" loading={savePw.isPending}>Change password</Button>
          </form>
        </Card>
        <Card title="Where you're signed in" className="lg:col-span-2" padded={false}>
          <Table>
            <thead><tr><Th>Device</Th><Th>IP</Th><Th>Signed in</Th><Th>Last active</Th><Th /></tr></thead>
            <tbody>
              {sessions?.map((s) => (
                <tr key={s.id}>
                  <Td><span className="flex items-center gap-2"><Monitor className="h-4 w-4 text-slate-400" /><span className="max-w-[22rem] truncate text-xs" title={s.user_agent}>{s.user_agent || "Unknown"}</span>{s.current && <Badge tone="green">this device</Badge>}</span></Td>
                  <Td className="font-mono text-xs">{s.ip_address}</Td>
                  <Td>{dateTime(s.created_at)}</Td>
                  <Td>{dateTime(s.last_seen_at)}</Td>
                  <Td>{!s.current && <Button size="sm" variant="ghost" loading={revoke.isPending} onClick={() => revoke.mutate(s.id)}>Sign out</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>
    </>
  );
}
