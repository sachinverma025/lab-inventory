import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { SessionInfo } from "../lib/types";
import { dateTime } from "../lib/format";
import { Badge, Button, Card, ErrorBox, Field, Input, Table, Td, Th } from "../components/ui";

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
    <div className="grid grid-cols-1 gap-[14px] lg:grid-cols-2">
      <Card title={`Profile — @${user?.username}`} subtitle={`Role: ${user?.role}`}>
        <form onSubmit={(e) => (e.preventDefault(), saveProfile.mutate(undefined))} className="space-y-3">
          <Field label="Full Name" hint="Shown on every entry you make">
            <Input value={p.full_name} onChange={(e) => setP({ ...p, full_name: e.target.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} />
          </Field>
          <ErrorBox error={saveProfile.error} />
          <Button type="submit" variant="primary" loading={saveProfile.isPending}>
            Save Profile
          </Button>
        </form>
      </Card>

      <Card title="Change Password">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pw.new_password !== pw.confirm) return setPwError(new Error("The two new passwords don't match."));
            setPwError(null);
            savePw.mutate(undefined);
          }}
          className="space-y-3"
        >
          <Field label="Current Password">
            <Input type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} required />
          </Field>
          <Field label="New Password" hint="At least 8 characters, mixing letters and numbers or symbols">
            <Input type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} required />
          </Field>
          <Field label="Confirm New Password">
            <Input type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required />
          </Field>
          <ErrorBox error={pwError || savePw.error} />
          <Button type="submit" variant="primary" loading={savePw.isPending}>
            Change Password
          </Button>
        </form>
      </Card>

      <Card title="Where You're Signed In" className="lg:col-span-2">
        <Table>
          <thead>
            <tr>
              <Th>Device</Th>
              <Th>IP</Th>
              <Th>Signed In</Th>
              <Th>Last Active</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {sessions?.map((s) => (
              <tr key={s.id} className="hover:bg-[#2563eb]/[0.04]">
                <Td>
                  <span className="flex items-center gap-2">
                    <Monitor className="h-4 w-4 text-[var(--muted)]" />
                    <span className="max-w-[22rem] truncate text-[12px]" title={s.user_agent}>
                      {s.user_agent || "Unknown"}
                    </span>
                    {s.current && <Badge tone="green">this device</Badge>}
                  </span>
                </Td>
                <Td className="font-mono">{s.ip_address}</Td>
                <Td className="font-mono">{dateTime(s.created_at)}</Td>
                <Td className="font-mono">{dateTime(s.last_seen_at)}</Td>
                <Td>
                  {!s.current && (
                    <Button size="sm" variant="outline" loading={revoke.isPending} onClick={() => revoke.mutate(s.id)}>
                      Sign Out
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
