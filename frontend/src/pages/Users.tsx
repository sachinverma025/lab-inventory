import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { Role, User } from "../lib/types";
import { dateTime } from "../lib/format";
import { Badge, Button, Card, Confirm, ErrorBox, Field, Input, Modal, Select, Spinner, Table, Td, Th } from "../components/ui";

const ROLES: Role[] = ["admin", "manager", "operator", "viewer"];
const roleTone = { admin: "red", manager: "purple", operator: "blue", viewer: "gray" } as const;

function tempPassword() {
  const words = "Lab Volt Ohm Amp Chip Coil Relay Probe Gear Bolt".split(" ");
  const n = crypto.getRandomValues(new Uint32Array(3));
  return `${words[n[0] % words.length]}-${words[n[1] % words.length]}-${1000 + (n[2] % 9000)}`;
}

export function UsersPage() {
  const { user: me } = useAuth();
  const { data, isLoading, error } = useQuery({ queryKey: ["users"], queryFn: () => api.get<{ users: User[]; roles: Record<Role, string> }>("/users") });
  const [creating, setCreating] = useState(false);
  const [reset, setReset] = useState<{ user: User; password: string } | null>(null);
  const [del, setDel] = useState<User | null>(null);
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);

  const update = useAction((v: { id: number; body: Record<string, unknown> }) => api.patch<User>(`/users/${v.id}`, v.body), { ok: "User updated." });
  const doReset = useAction(() => api.post(`/users/${reset!.user.id}/password`, { password: reset!.password }), {
    onDone: () => (setShown({ username: reset!.user.username, password: reset!.password }), setReset(null)),
  });
  const remove = useAction(() => api.del(`/users/${del!.id}`), { ok: "User deleted.", onDone: () => setDel(null) });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;

  return (
    <>
      <Card className="mb-4" title="Role Permissions">
        <dl className="grid gap-2 text-[12.5px] sm:grid-cols-2">
          {ROLES.map((r) => (
            <div key={r} className="flex items-start gap-2">
              <dt><Badge tone={roleTone[r]}>{r}</Badge></dt>
              <dd className="text-[var(--muted)]">{data.roles[r]}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card
        title="Team Accounts"
        actions={
          <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
            + Add User
          </Button>
        }
      >
        <Table>
          <thead>
            <tr>
              <Th>User</Th>
              <Th>Role</Th>
              <Th>Status</Th>
              <Th>Last Login</Th>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {data.users.map((u) => (
              <tr key={u.id} className={u.is_active ? "hover:bg-[#2563eb]/[0.04]" : "opacity-55 hover:bg-[#2563eb]/[0.04]"}>
                <Td>
                  <div className="font-semibold">
                    {u.display_name}
                    {u.id === me?.id && <span className="ml-1 text-[11.5px] text-[var(--muted)]">(you)</span>}
                  </div>
                  <div className="font-mono text-[11.5px] text-[var(--muted)]">
                    @{u.username}
                    {u.email && ` · ${u.email}`}
                  </div>
                </Td>
                <Td>
                  <Select
                    className="w-32"
                    value={u.role}
                    onChange={(e) => update.mutate({ id: u.id, body: { role: e.target.value } })}
                    aria-label={`Role for ${u.username}`}
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {u.is_active ? <Badge tone="green">active</Badge> : <Badge>disabled</Badge>}
                    {u.locked && <Badge tone="red">locked out</Badge>}
                    {u.must_change_password && <Badge tone="amber">temp password</Badge>}
                  </div>
                </Td>
                <Td className="whitespace-nowrap font-mono">{dateTime(u.last_login_at)}</Td>
                <Td className="whitespace-nowrap">
                  <div className="flex flex-wrap gap-1">
                    {u.locked && (
                      <Button size="sm" variant="amber" onClick={() => update.mutate({ id: u.id, body: { unlock: true } })}>
                        Unlock
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setReset({ user: u, password: tempPassword() })}>
                      Reset Password
                    </Button>
                    {u.id !== me?.id && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => update.mutate({ id: u.id, body: { is_active: !u.is_active } })}>
                          {u.is_active ? "Disable" : "Enable"}
                        </Button>
                        <Button size="sm" variant="outline" className="text-[var(--rose)]" onClick={() => setDel(u)}>
                          Delete
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      {creating && <NewUser onClose={() => setCreating(false)} onCreated={(username, password) => setShown({ username, password })} />}
      <Confirm
        open={!!reset}
        title={`Reset password for ${reset?.user.display_name}?`}
        confirmLabel="Reset Password"
        loading={doReset.isPending}
        onClose={() => setReset(null)}
        onConfirm={() => doReset.mutate(undefined)}
        body="They'll be signed out everywhere and must choose a new password at next sign in."
      />
      <Confirm
        open={!!del}
        danger
        title={`Delete ${del?.display_name}?`}
        confirmLabel="Delete User"
        loading={remove.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => remove.mutate(undefined)}
        body="Their past entries keep their name. If you might need them again, Disable is safer."
      />
      <Modal open={!!shown} onClose={() => setShown(null)} title="Temporary Password" footer={<Button variant="primary" onClick={() => setShown(null)}>Done</Button>}>
        <p className="text-[13px]">
          Share this with <b>@{shown?.username}</b> privately. They&apos;ll be asked to change it at first sign-in.
        </p>
        <div className="mt-3 select-all rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-center font-mono text-[18px] font-bold">
          {shown?.password}
        </div>
      </Modal>
    </>
  );
}

function NewUser({ onClose, onCreated }: { onClose: () => void; onCreated: (username: string, password: string) => void }) {
  const [f, setF] = useState({ username: "", full_name: "", email: "", role: "operator" as Role, password: tempPassword() });
  const save = useAction(() => api.post<User>("/users", f), { ok: (u) => `@${u.username} created.`, onDone: (u) => (onClose(), onCreated(u.username, f.password)) });
  return (
    <Modal
      open
      onClose={onClose}
      title="Add New User"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="newuser" loading={save.isPending}>
            Create User
          </Button>
        </>
      }
    >
      <form id="newuser" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Full Name" hint="Shown on every entry they make">
          <Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />
        </Field>
        <Field label="Username *" hint="Letters, digits, dot, dash or underscore">
          <Input autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} required />
        </Field>
        <Field label="Email (optional)">
          <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
        </Field>
        <Field label="Role">
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </Select>
        </Field>
        <Field label="Temporary Password" hint="Must be changed on first sign-in" className="sm:col-span-2">
          <Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className="font-mono" />
        </Field>
        <div className="sm:col-span-2"><ErrorBox error={save.error} /></div>
      </form>
    </Modal>
  );
}
