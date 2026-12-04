import { useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useCoding } from "../lib/hooks";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, Spinner, Table, Td, Th } from "../components/ui";

export function CodingPage() {
  const { can } = useAuth();
  const { data, isLoading, error } = useCoding();
  const [cat, setCat] = useState<{ code: string; name: string; editing?: string } | null>(null);
  const [pref, setPref] = useState<{ prefix: string; description: string; editing?: string } | null>(null);
  const [del, setDel] = useState<{ kind: "categories" | "prefixes"; key: string } | null>(null);

  const saveCat = useAction(
    () => (cat?.editing ? api.put(`/coding/categories/${cat.editing}`, { code: cat.code, name: cat.name }) : api.post("/coding/categories", { code: cat?.code, name: cat?.name })),
    { ok: "Category updated & inventory synced", onDone: () => setCat(null) },
  );
  const savePref = useAction(
    () => (pref?.editing ? api.put(`/coding/prefixes/${pref.editing}`, { prefix: pref.prefix, description: pref.description }) : api.post("/coding/prefixes", { prefix: pref?.prefix, description: pref?.description })),
    { ok: "Prefix updated & inventory synced", onDone: () => setPref(null) },
  );
  const remove = useAction(() => api.del(`/coding/${del?.kind}/${encodeURIComponent(del?.key ?? "")}`), { ok: "Deleted", onDone: () => setDel(null) });

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const m = can("manager");

  return (
    <>
      <div className="grid grid-cols-1 gap-[14px] lg:grid-cols-2">
        <Card
          title="Categories (3-Letter CAT)"
          actions={
            m && (
              <Button size="sm" variant="primary" onClick={() => setCat({ code: "", name: "" })}>
                + Add Category
              </Button>
            )
          }
        >
          {data.categories.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>CAT</Th>
                  <Th>Category Name</Th>
                  <Th className="text-right">Items</Th>
                  {m && <Th>Action</Th>}
                </tr>
              </thead>
              <tbody>
                {data.categories.map((c) => (
                  <tr key={c.code} className="hover:bg-[#2563eb]/[0.04]">
                    <Td className="font-mono font-bold">{c.code}</Td>
                    <Td>{c.name}</Td>
                    <Td className="text-right">{c.item_count}</Td>
                    {m && (
                      <Td className="whitespace-nowrap">
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" onClick={() => setCat({ code: c.code, name: c.name, editing: c.code })}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={c.item_count > 0}
                            title={c.item_count ? "Has active items" : "Delete"}
                            className="text-[var(--rose)]"
                            onClick={() => setDel({ kind: "categories", key: c.code })}
                          >
                            Delete
                          </Button>
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No categories yet" />
          )}

          <div className="mt-3 text-[12px] leading-[1.6] text-[var(--muted)]">
            <strong>Coding Rules:</strong>
            <br />
            1. Format: <span className="font-mono">CAT-SUB-NNN</span> (e.g. <span className="font-mono">CON-JST-005</span>)
            <br />
            2. One code belongs to one item forever — never reuse retired codes.
          </div>
        </Card>

        <Card
          title="Prefixes & Next Auto Code"
          actions={
            m && (
              <Button size="sm" variant="primary" onClick={() => setPref({ prefix: "", description: "" })}>
                + Add Prefix
              </Button>
            )
          }
        >
          {data.prefixes.length ? (
            <Table className="max-h-[540px] overflow-auto">
              <thead>
                <tr>
                  <Th>PREFIX</Th>
                  <Th>Description</Th>
                  <Th>NEXT CODE</Th>
                  {m && <Th>Action</Th>}
                </tr>
              </thead>
              <tbody>
                {data.prefixes.map((p) => (
                  <tr key={p.prefix} className="hover:bg-[#2563eb]/[0.04]">
                    <Td className="whitespace-nowrap font-mono font-bold">{p.prefix}</Td>
                    <Td>{p.description}</Td>
                    <Td className="whitespace-nowrap font-mono">
                      <Badge tone="blue">{p.next_code}</Badge>
                    </Td>
                    {m && (
                      <Td className="whitespace-nowrap">
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" onClick={() => setPref({ prefix: p.prefix, description: p.description, editing: p.prefix })}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-[var(--rose)]"
                            onClick={() => setDel({ kind: "prefixes", key: p.prefix })}
                          >
                            Delete
                          </Button>
                        </div>
                      </Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No prefixes yet" />
          )}
        </Card>
      </div>

      {cat && (
        <Modal
          open
          onClose={() => setCat(null)}
          title={cat.editing ? `Edit Category — ${cat.editing}` : "Add Category"}
          footer={
            <>
              <Button onClick={() => setCat(null)}>Cancel</Button>
              <Button variant="primary" loading={saveCat.isPending} onClick={() => saveCat.mutate(undefined)}>
                {cat.editing ? "Save Category" : "Add Category"}
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="3-Letter Code *">
              <Input
                maxLength={3}
                className="font-mono uppercase"
                placeholder="e.g. ANT"
                value={cat.code}
                onChange={(e) => setCat({ ...cat, code: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field label="Category Name *">
              <Input
                placeholder="e.g. Antenna Parts"
                value={cat.name}
                onChange={(e) => setCat({ ...cat, name: e.target.value })}
              />
            </Field>
          </div>
          {cat.editing && (
            <p className="mt-2 text-[12px] text-[var(--muted)]">
              Changing the category code or name automatically updates all matching inventory items and prefixes.
            </p>
          )}
          <div className="mt-2"><ErrorBox error={saveCat.error} /></div>
        </Modal>
      )}

      {pref && (
        <Modal
          open
          onClose={() => setPref(null)}
          title={pref.editing ? `Edit Prefix — ${pref.editing}` : "Add Prefix (CAT-SUB)"}
          footer={
            <>
              <Button onClick={() => setPref(null)}>Cancel</Button>
              <Button variant="primary" loading={savePref.isPending} onClick={() => savePref.mutate(undefined)}>
                {pref.editing ? "Save Prefix" : "Add Prefix"}
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Prefix (CAT-SUB) *">
              <Input
                className="font-mono uppercase"
                placeholder="e.g. CON-USB"
                value={pref.prefix}
                onChange={(e) => setPref({ ...pref, prefix: e.target.value.toUpperCase() })}
              />
            </Field>
            <Field label="Description *">
              <Input
                placeholder="e.g. USB Type-C connector"
                value={pref.description}
                onChange={(e) => setPref({ ...pref, description: e.target.value })}
              />
            </Field>
          </div>
          {pref.editing && (
            <p className="mt-2 text-[12px] text-[var(--muted)]">
              Changing this prefix automatically updates matching inventory item codes and categories.
            </p>
          )}
          <div className="mt-2"><ErrorBox error={savePref.error} /></div>
        </Modal>
      )}

      <Confirm
        open={!!del}
        danger
        title={`Delete ${del?.key}?`}
        confirmLabel="Delete"
        loading={remove.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => remove.mutate(undefined)}
        body="Existing item codes are not changed."
      />
    </>
  );
}
