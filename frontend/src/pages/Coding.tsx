import { useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useCoding } from "../lib/hooks";
import { Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Table, Td, Th } from "../components/ui";

/**
 * The item code system, same as the original app:  CAT-PREFIX-NNN
 *   CAT    = 3-letter category (CON = connector)
 *   PREFIX = sub-family inside it (CON-SMA = SMA connectors)
 *   NNN    = running number, handed out automatically and never reused
 */
export function CodingPage() {
  const { can } = useAuth();
  const { data, isLoading, error } = useCoding();
  const [cat, setCat] = useState<{ code: string; name: string; editing?: string } | null>(null);
  const [pref, setPref] = useState<{ prefix: string; description: string; editing?: string } | null>(null);
  const [del, setDel] = useState<{ kind: "categories" | "prefixes"; key: string } | null>(null);

  const saveCat = useAction(
    () => (cat?.editing ? api.put(`/coding/categories/${cat.editing}`, { code: cat.code, name: cat.name }) : api.post("/coding/categories", { code: cat?.code, name: cat?.name })),
    { ok: "Category saved.", onDone: () => setCat(null) },
  );
  const savePref = useAction(
    () => (pref?.editing ? api.put(`/coding/prefixes/${pref.editing}`, { prefix: pref.prefix, description: pref.description }) : api.post("/coding/prefixes", { prefix: pref?.prefix, description: pref?.description })),
    { ok: "Prefix saved.", onDone: () => setPref(null) },
  );
  const remove = useAction(() => api.del(`/coding/${del?.kind}/${encodeURIComponent(del?.key ?? "")}`), { ok: "Deleted.", onDone: () => setDel(null) });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const m = can("manager");

  return (
    <>
      <PageHeader title="Item coding system" subtitle={<>Codes look like <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">CON-SMA-001</code>: category, prefix, then a number that's never reused.</>} />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Categories" padded={false} actions={m && <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setCat({ code: "", name: "" })}>Add</Button>}>
          {data.categories.length ? (
            <Table>
              <thead><tr><Th>Code</Th><Th>Name</Th><Th className="text-right">Items</Th>{m && <Th />}</tr></thead>
              <tbody>
                {data.categories.map((c) => (
                  <tr key={c.code}>
                    <Td className="font-mono font-semibold">{c.code}</Td>
                    <Td>{c.name}</Td>
                    <Td className="text-right">{c.item_count}</Td>
                    {m && (
                      <Td className="whitespace-nowrap text-right">
                        <button onClick={() => setCat({ code: c.code, name: c.name, editing: c.code })} className="p-1 text-slate-400 hover:text-brand-600" aria-label={`Edit ${c.code}`}><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setDel({ kind: "categories", key: c.code })} disabled={c.item_count > 0} title={c.item_count ? "Has items" : "Delete"} className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-20" aria-label={`Delete ${c.code}`}><Trash2 className="h-4 w-4" /></button>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : <Empty title="No categories yet" />}
        </Card>
        <Card title="Prefixes" padded={false} actions={m && <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setPref({ prefix: "", description: "" })}>Add</Button>}>
          {data.prefixes.length ? (
            <Table>
              <thead><tr><Th>Prefix</Th><Th>Description</Th><Th>Next code</Th>{m && <Th />}</tr></thead>
              <tbody>
                {data.prefixes.map((p) => (
                  <tr key={p.prefix}>
                    <Td className="font-mono font-semibold">{p.prefix}</Td>
                    <Td>{p.description}</Td>
                    <Td className="font-mono text-xs text-brand-600">{p.next_code}</Td>
                    {m && (
                      <Td className="whitespace-nowrap text-right">
                        <button onClick={() => setPref({ prefix: p.prefix, description: p.description, editing: p.prefix })} className="p-1 text-slate-400 hover:text-brand-600" aria-label={`Edit ${p.prefix}`}><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setDel({ kind: "prefixes", key: p.prefix })} className="p-1 text-slate-400 hover:text-red-600" aria-label={`Delete ${p.prefix}`}><Trash2 className="h-4 w-4" /></button>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : <Empty title="No prefixes yet" />}
        </Card>
      </div>

      {cat && (
        <Modal open onClose={() => setCat(null)} title={cat.editing ? `Edit ${cat.editing}` : "Add category"} footer={<><Button onClick={() => setCat(null)}>Cancel</Button><Button variant="primary" loading={saveCat.isPending} onClick={() => saveCat.mutate(undefined)}>Save</Button></>}>
          <div className="space-y-3">
            <Field label="3-letter code" hint={cat.editing ? "Renaming the code updates every item that uses it" : "Letters only, e.g. CAB"}><Input maxLength={3} className="font-mono uppercase" value={cat.code} onChange={(e) => setCat({ ...cat, code: e.target.value.toUpperCase() })} /></Field>
            <Field label="Name"><Input value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} /></Field>
            <ErrorBox error={saveCat.error} />
          </div>
        </Modal>
      )}
      {pref && (
        <Modal open onClose={() => setPref(null)} title={pref.editing ? `Edit ${pref.editing}` : "Add prefix"} footer={<><Button onClick={() => setPref(null)}>Cancel</Button><Button variant="primary" loading={savePref.isPending} onClick={() => savePref.mutate(undefined)}>Save</Button></>}>
          <div className="space-y-3">
            <Field label="Prefix" hint="Category code, dash, a short family name: CON-SMA"><Input className="font-mono uppercase" value={pref.prefix} onChange={(e) => setPref({ ...pref, prefix: e.target.value.toUpperCase() })} /></Field>
            <Field label="Description"><Input value={pref.description} onChange={(e) => setPref({ ...pref, description: e.target.value })} /></Field>
            <ErrorBox error={savePref.error} />
          </div>
        </Modal>
      )}
      <Confirm open={!!del} danger title={`Delete ${del?.key}?`} confirmLabel="Delete" loading={remove.isPending} onClose={() => setDel(null)} onConfirm={() => remove.mutate(undefined)} body="Existing item codes are not changed." />
    </>
  );
}
