import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, Checkbox, ErrorBox, Field, Input } from "../components/ui";

function AuthShell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 to-slate-100 p-4 dark:from-slate-950 dark:to-slate-900">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-5 flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="h-10 w-10" />
          <div>
            <h1 className="text-lg font-bold">{title}</h1>
            {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

const PASSWORD_HINT = "At least 8 characters, mixing letters and numbers or symbols. Not the same as the username.";

export function LoginPage() {
  const { status, refresh } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/login", { username, password });
      await refresh();
    } catch (err) {
      setError(err);
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title={status?.lab_name || "Lab Inventory"} subtitle="Sign in to continue">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Username">
          <Input autoFocus autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Sign in
        </Button>
        <p className="text-center text-xs text-slate-500">Forgot your password? Ask your lab admin to reset it.</p>
      </form>
    </AuthShell>
  );
}

/** Runs once, on a brand-new install: creates the first admin account. */
export function SetupPage() {
  const { refresh, status } = useAuth();
  const [f, setF] = useState({ lab_name: "Electronics Lab", full_name: "", username: "admin", password: "", confirm: "", seed_starter: true, setup_code: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.password !== f.confirm) return setError(new Error("The two passwords don't match."));
    setBusy(true);
    setError(null);
    try {
      const { confirm: _c, ...body } = f;
      void _c;
      await api.post("/auth/setup", body);
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title="Welcome! Let's set up" subtitle="Create the first admin account. This page only appears once.">
      <form onSubmit={submit} className="space-y-3">
        {status?.setup_code_required && (
          <Field label="Setup code" hint="The LABINV_SETUP_CODE value from the app's settings on Vercel.">
            <Input autoComplete="off" value={f.setup_code} onChange={(e) => set("setup_code")(e.target.value)} required />
          </Field>
        )}
        <Field label="Lab name">
          <Input value={f.lab_name} onChange={(e) => set("lab_name")(e.target.value)} />
        </Field>
        <Field label="Your full name">
          <Input autoFocus value={f.full_name} onChange={(e) => set("full_name")(e.target.value)} placeholder="Shown on every entry you make" />
        </Field>
        <Field label="Admin username">
          <Input autoCapitalize="none" autoComplete="username" value={f.username} onChange={(e) => set("username")(e.target.value)} required />
        </Field>
        <Field label="Password" hint={PASSWORD_HINT}>
          <Input type="password" autoComplete="new-password" value={f.password} onChange={(e) => set("password")(e.target.value)} required />
        </Field>
        <Field label="Confirm password">
          <Input type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => set("confirm")(e.target.value)} required />
        </Field>
        <Checkbox label="Add starter item codes (CON, ELC, MEC, SCR)" checked={f.seed_starter} onChange={set("seed_starter")} />
        <p className="text-xs text-slate-500">Have data from the old desktop app? Skip the starter codes and use Import / export → “Old app data” after this.</p>
        <ErrorBox error={error} />
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Create admin & start
        </Button>
      </form>
    </AuthShell>
  );
}

/** Shown when an admin created the account or reset the password. */
export function ForcePasswordPage() {
  const { user, refresh } = useAuth();
  const qc = useQueryClient();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== confirm) return setError(new Error("The two new passwords don't match."));
    setBusy(true);
    setError(null);
    try {
      await api.post("/me/password", { current_password: cur, new_password: next });
      qc.clear();
      await refresh();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell title={`Hi ${user?.display_name}`} subtitle="Please choose your own password before you start.">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Temporary password (from your admin)">
          <Input type="password" autoComplete="current-password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} required />
        </Field>
        <Field label="New password" hint={PASSWORD_HINT}>
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        </Field>
        <Field label="Confirm new password">
          <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </Field>
        <ErrorBox error={error} />
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          Save & continue
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          onClick={async () => {
            await api.post("/auth/logout").catch(() => undefined);
            await refresh();
          }}
        >
          Log out
        </Button>
      </form>
    </AuthShell>
  );
}
