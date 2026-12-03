import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Lock, Plus, Trash2, UserCheck, UserX } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { Role, User } from "../lib/types";
import { dateTime } from "../lib/format";
import { Badge, Button, Card, Confirm, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Table, Td, Th } from "../components/ui";

const ROLES: Role[] = ["admin", "manager", "operator", "viewer"];
const roleTone = { admin: "red", manager: "purple", operator: "blue", viewer: "gray" } as const;

/** A random temporary password the admin can read out or message. The user must change it at first login. */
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
      <PageHeader title="Users" subtitle="Everyone who can sign in, and what they're allowed to do" actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>Add user</Button>} />
      <Card className="mb-5" title="Roles">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          {ROLES.map((r) => (
            <div key={r} className="flex gap-2"><dt><Badge tone={roleTone[r]}>{r}</Badge></dt><dd className="text-slate-600 dark:text-slate-300">{data.roles[r]}</dd></div>
          ))}
        </dl>
      </Card>
      <Card padded={false}>
        <Table>
          <thead><tr><Th>User</Th><Th>Role</Th><Th>Status</Th><Th>Last login</Th><Th /></tr></thead>
          <tbody>
            {data.users.map((u) => (
              <tr key={u.id} className={u.is_active ? "" : "opacity-60"}>
                <Td>
                  <div className="font-medium">{u.display_name}{u.id === me?.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}</div>
                  <div className="text-xs text-slate-500">@{u.username}{u.email && ` · ${u.email}`}</div>
                </Td>
                <Td>
                  <Select className="h-8 w-32" value={u.role} onChange={(e) => update.mutate({ id: u.id, body: { role: e.target.value } })} aria-label={`Role for ${u.username}`}>
                    {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </Select>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {u.is_active ? <Badge tone="green">active</Badge> : <Badge>disabled</Badge>}
                    {u.locked && <Badge tone="red">locked out</Badge>}
                    {u.must_change_password && <Badge tone="amber">temp password</Badge>}
                  </div>
                </Td>
                <Td className="whitespace-nowrap">{dateTime(u.last_login_at)}</Td>
                <Td className="whitespace-nowrap text-right">
                  {u.locked && <Button size="sm" variant="ghost" icon={<Lock className="h-3.5 w-3.5" />} onClick={() => update.mutate({ id: u.id, body: { unlock: true } })}>Unlock</Button>}
                  <Button size="sm" variant="ghost" icon={<KeyRound className="h-3.5 w-3.5" />} onClick={() => setReset({ user: u, password: tempPassword() })}>Reset password</Button>
                  {u.id !== me?.id && (
                    <Button size="sm" variant="ghost" icon={u.is_active ? <UserX className="h-3.5 w-3.5" /> : <UserCheck className="h-3.5 w-3.5" />} onClick={() => update.mutate({ id: u.id, body: { is_active: !u.is_active } })}>
                      {u.is_active ? "Disable" : "Enable"}
                    </Button>
                  )}
                  {u.id !== me?.id && <button onClick={() => setDel(u)} className="p-1 text-slate-400 hover:text-red-600" aria-label={`Delete ${u.username}`}><Trash2 className="h-4 w-4" /></button>}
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
        confirmLabel="Reset password"
        loading={doReset.isPending}
        onClose={() => setReset(null)}
        onConfirm={() => doReset.mutate(undefined)}
        body="They'll be signed out everywhere and must choose a new password when they next sign in. You'll see the temporary password on the next screen."
      />
      <Confirm
        open={!!del}
        danger
        title={`Delete ${del?.display_name}?`}
        confirmLabel="Delete user"
        loading={remove.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => remove.mutate(undefined)}
        body="Their past entries keep their name. If you might need them again, Disable is safer."
      />
      <Modal open={!!shown} onClose={() => setShown(null)} title="Temporary password" footer={<Button variant="primary" onClick={() => setShown(null)}>Done</Button>}>
        <p className="text-sm">Give this to <b>@{shown?.username}</b> in person or by a private message. They'll be asked to change it at first sign-in. It won't be shown again.</p>
        <div className="mt-3 select-all rounded-lg bg-slate-100 p-3 text-center font-mono text-lg dark:bg-slate-800">{shown?.password}</div>
      </Modal>
    </>
  );
}

function NewUser({ onClose, onCreated }: { onClose: () => void; onCreated: (username: string, password: string) => void }) {
  const [f, setF] = useState({ username: "", full_name: "", email: "", role: "operator" as Role, password: tempPassword() });
  const save = useAction(() => api.post<User>("/users", f), { ok: (u) => `@${u.username} created.`, onDone: (u) => (onClose(), onCreated(u.username, f.password)) });
  return (
    <Modal open onClose={onClose} title="Add user" footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="newuser" loading={save.isPending}>Create user</Button></>}>
      <form id="newuser" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="space-y-3">
        <Field label="Full name" hint="Shown on every entry they make"><Input value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="Username" hint="Letters, digits, dot, dash or underscore"><Input autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} required /></Field>
        <Field label="Email (optional)"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Role">
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</Select>
        </Field>
        <Field label="Temporary password" hint="They must change it at first sign-in"><Input value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className="font-mono" /></Field>
        <ErrorBox error={save.error} />
      </form>
    </Modal>
  );
}
