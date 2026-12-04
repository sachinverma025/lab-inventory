import { useEffect, useState } from "react";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { useAction, useSettings } from "../lib/hooks";
import type { Settings } from "../lib/types";
import { Button, Card, Checkbox, ErrorBox, Field, Input, Spinner } from "../components/ui";

export function SettingsPage() {
  const { refresh } = useAuth();
  const { data, isLoading } = useSettings();
  const [f, setF] = useState<Settings | null>(null);
  const [units, setUnits] = useState("");

  useEffect(() => {
    if (data) {
      setF(data);
      setUnits(data.units.join(", "));
    }
  }, [data]);

  const save = useAction(
    () => api.put("/settings", { ...f, units: units.split(",").map((u) => u.trim().toUpperCase()).filter(Boolean) }),
    { ok: "Settings saved", onDone: () => refresh() },
  );

  if (isLoading || !f) return <Spinner />;
  return (
    <Card title="Lab Settings (Admin Only)" subtitle="Lab title, currency, units, label footer, and stock rules" className="max-w-2xl">
      <form onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Lab Title" hint="Shown in sidebar, login page, dashboard, and Excel exports" className="sm:col-span-2">
          <Input value={f.lab_name} onChange={(e) => setF({ ...f, lab_name: e.target.value })} />
        </Field>
        <Field label="Currency Symbol">
          <Input value={f.currency_symbol} onChange={(e) => setF({ ...f, currency_symbol: e.target.value })} />
        </Field>
        <Field label="Label Footer" hint="Small text at bottom of printed bin labels">
          <Input value={f.label_footer} onChange={(e) => setF({ ...f, label_footer: e.target.value })} />
        </Field>
        <Field label="Units (comma separated)" hint="Offered when adding/editing items" className="sm:col-span-2">
          <Input value={units} onChange={(e) => setUnits(e.target.value)} />
        </Field>
        <div className="sm:col-span-2">
          <Checkbox
            label="Allow everyone (not just managers) to take stock below zero"
            checked={f.allow_negative_stock}
            onChange={(v) => setF({ ...f, allow_negative_stock: v })}
          />
          <p className="ml-6 mt-1 text-[11.5px] text-[var(--muted)]">
            Leave off unless needed; negative stock usually means an IN entry was missed.
          </p>
        </div>
        <div className="sm:col-span-2">
          <ErrorBox error={save.error} />
        </div>
        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" variant="primary" loading={save.isPending}>
            Save Settings
          </Button>
        </div>
      </form>
    </Card>
  );
}
