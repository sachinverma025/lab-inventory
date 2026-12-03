import { useMemo, useState } from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useVendors } from "../lib/hooks";
import type { Vendor } from "../lib/types";
import { money, num } from "../lib/format";
import { Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, Table, Td, Textarea, Th } from "../components/ui";

export function VendorsPage() {
  const { can } = useAuth();
  const { data, isLoading, error } = useVendors();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Vendor | "new" | null>(null);
  const [del, setDel] = useState<Vendor | null>(null);
  const remove = useAction((id: number) => api.del(`/vendors/${id}`), { ok: "Vendor deleted.", onDone: () => setDel(null) });

  const rows = useMemo(() => {
    const t = search.toLowerCase();
    return (data ?? []).filter((v) => !t || [v.name, v.vendor_code, v.contact_person, v.items_supplied, v.mobile, v.email].some((f) => f?.toLowerCase().includes(t)));
  }, [data, search]);

  return (
    <>
      <PageHeader
        title="Vendors"
        subtitle="Suppliers, their contacts and how much you've bought from each"
        actions={can("manager") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing("new")}>Add vendor</Button>}
      />
      <Card padded={false}>
        <div className="border-b border-slate-200 p-3 dark:border-slate-800">
          <Input placeholder="Search name, contact, items supplied…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <div className="p-4"><ErrorBox error={error} /></div>
        ) : !rows.length ? (
          <Empty title={data?.length ? "No vendors match" : "No vendors yet"} />
        ) : (
          <Table>
            <thead>
              <tr><Th>Code</Th><Th>Name</Th><Th>Contact</Th><Th>Phone / email</Th><Th>GSTIN</Th><Th>Supplies</Th><Th className="text-right">Purchases</Th><Th className="text-right">Value</Th>{can("manager") && <Th />}</tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id}>
                  <Td className="font-mono text-xs">{v.vendor_code}</Td>
                  <Td className="font-medium">{v.name}</Td>
                  <Td>{v.contact_person}</Td>
                  <Td className="text-xs">
                    {v.mobile && <a href={`tel:${v.mobile}`} className="block text-brand-600">{v.mobile}</a>}
                    {v.email && <a href={`mailto:${v.email}`} className="block text-brand-600">{v.email}</a>}
                  </Td>
                  <Td className="font-mono text-xs">{v.gstin}</Td>
                  <Td className="max-w-[14rem] truncate text-xs">{v.items_supplied}</Td>
                  <Td className="text-right">{num(v.purchases)}</Td>
                  <Td className="text-right">{money(v.purchase_value)}</Td>
                  {can("manager") && (
                    <Td className="whitespace-nowrap">
                      <button onClick={() => setEditing(v)} className="rounded p-1 text-slate-400 hover:text-brand-600" aria-label={`Edit ${v.name}`}><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setDel(v)} className="rounded p-1 text-slate-400 hover:text-red-600" aria-label={`Delete ${v.name}`}><Trash2 className="h-4 w-4" /></button>
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {editing && <VendorForm vendor={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      <Confirm
        open={!!del}
        danger
        title={`Delete ${del?.name}?`}
        confirmLabel="Delete vendor"
        loading={remove.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => del && remove.mutate(del.id)}
        body="Past entries and purchase orders keep the vendor's name. A vendor with open purchase orders can't be deleted."
      />
    </>
  );
}

function VendorForm({ vendor, onClose }: { vendor: Vendor | null; onClose: () => void }) {
  const fields = ["name", "contact_person", "mobile", "email", "gstin", "address", "items_supplied", "remarks"] as const;
  const [f, setF] = useState<Record<(typeof fields)[number], string>>(() => Object.fromEntries(fields.map((k) => [k, vendor?.[k] ?? ""])) as Record<(typeof fields)[number], string>);
  const set = (k: (typeof fields)[number]) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = useAction(() => (vendor ? api.put(`/vendors/${vendor.id}`, f) : api.post("/vendors", f)), { ok: "Vendor saved.", onDone: onClose });
  return (
    <Modal open wide onClose={onClose} title={vendor ? `Edit ${vendor.name}` : "Add vendor"} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" form="vendorform" loading={save.isPending}>Save</Button></>}>
      <form id="vendorform" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Name" className="sm:col-span-2"><Input value={f.name} onChange={set("name")} required /></Field>
        <Field label="Contact person"><Input value={f.contact_person} onChange={set("contact_person")} /></Field>
        <Field label="Mobile"><Input type="tel" value={f.mobile} onChange={set("mobile")} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="GSTIN"><Input value={f.gstin} onChange={set("gstin")} className="uppercase" /></Field>
        <Field label="Address" className="sm:col-span-2"><Textarea value={f.address} onChange={set("address")} rows={2} /></Field>
        <Field label="Items supplied" className="sm:col-span-2"><Input value={f.items_supplied} onChange={set("items_supplied")} placeholder="e.g. SMA connectors, RF cables" /></Field>
        <Field label="Remarks" className="sm:col-span-2"><Input value={f.remarks} onChange={set("remarks")} /></Field>
        <div className="sm:col-span-2"><ErrorBox error={save.error} /></div>
      </form>
    </Modal>
  );
}
