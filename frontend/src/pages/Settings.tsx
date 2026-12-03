import { useEffect, useState } from "react";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { useAction, useSettings } from "../lib/hooks";
import type { Settings } from "../lib/types";
import { Button, Card, Checkbox, ErrorBox, Field, Input, PageHeader, Spinner } from "../components/ui";

export function SettingsPage() {
  const { refresh } = useAuth();
  const { data, isLoading } = useSettings();
  const [f, setF] = useState<Settings | null>(null);
  const [units, setUnits] = useState("");
  useEffect(() => {
    if (data) (setF(data), setUnits(data.units.join(", ")));
  }, [data]);
  const save = useAction(() => api.put("/settings", { ...f, units: units.split(",").map((u) => u.trim().toUpperCase()).filter(Boolean) }), { ok: "Settings saved.", onDone: () => refresh() });

  if (isLoading || !f) return <Spinner />;
  return (
    <>
      <PageHeader title="Settings" subtitle="Lab-wide options. Only admins can change these." />
      <Card className="max-w-2xl">
        <form onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="space-y-4">
          <Field label="Lab name" hint="Shown on the login page, dashboard and exports"><Input value={f.lab_name} onChange={(e) => setF({ ...f, lab_name: e.target.value })} /></Field>
          <Field label="Currency symbol"><Input className="w-24" value={f.currency_symbol} onChange={(e) => setF({ ...f, currency_symbol: e.target.value })} /></Field>
          <Field label="Units" hint="Comma-separated; offered when adding items"><Input value={units} onChange={(e) => setUnits(e.target.value)} /></Field>
          <Field label="Label footer" hint="Small text at the bottom of printed labels, e.g. your lab or org name"><Input value={f.label_footer} onChange={(e) => setF({ ...f, label_footer: e.target.value })} /></Field>
          <div>
            <Checkbox label="Let everyone (not just managers) take stock below zero" checked={f.allow_negative_stock} onChange={(v) => setF({ ...f, allow_negative_stock: v })} />
            <p className="ml-6 mt-1 text-xs text-slate-500">Leave this off unless you really need it. Negative stock usually means an IN entry was missed.</p>
          </div>
          <ErrorBox error={save.error} />
          <Button type="submit" variant="primary" loading={save.isPending}>Save settings</Button>
        </form>
      </Card>
    </>
  );
}
