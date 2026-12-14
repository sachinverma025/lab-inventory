import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useVendors } from "../lib/hooks";
import type { Vendor } from "../lib/types";
import { money, num } from "../lib/format";
import { Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, Spinner, Table, Td, Textarea, Th } from "../components/ui";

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
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-2.5">
          <Input
            placeholder="Search vendor name, contact, items supplied…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-[220px] flex-1"
          />
          <span className="text-[12.5px] text-[var(--muted)]">{rows.length} vendor(s)</span>
          {can("manager") && (
            <Button size="sm" variant="primary" onClick={() => setEditing("new")}>
              + Add Vendor
            </Button>
          )}
        </div>

        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorBox error={error} />
        ) : !rows.length ? (
          <Empty title={data?.length ? "No vendors match" : "No vendors yet"} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Code</Th>
                <Th>Vendor Name</Th>
                <Th>Contact</Th>
                <Th>Phone / Email</Th>
                <Th>GSTIN</Th>
                <Th>Supplies</Th>
                <Th className="text-right">Purchases</Th>
                <Th className="text-right">Value</Th>
                {can("manager") && <Th>Actions</Th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id} className="hover:bg-[#2563eb]/[0.04]">
                  <Td className="font-mono font-semibold">{v.vendor_code}</Td>
                  <Td className="font-semibold">{v.name}</Td>
                  <Td>{v.contact_person || "-"}</Td>
                  <Td className="text-[12px]">
                    {v.mobile && (
                      <a href={`tel:${v.mobile}`} className="block text-[var(--primary)] hover:underline">
                        {v.mobile}
                      </a>
                    )}
                    {v.email && (
                      <a href={`mailto:${v.email}`} className="block text-[var(--primary)] hover:underline">
                        {v.email}
                      </a>
                    )}
                    {!v.mobile && !v.email && "-"}
                  </Td>
                  <Td className="font-mono">{v.gstin || "-"}</Td>
                  <Td className="max-w-[14rem] truncate">{v.items_supplied || "-"}</Td>
                  <Td className="text-right">{num(v.purchases)}</Td>
                  <Td className="text-right font-semibold">{money(v.purchase_value)}</Td>
                  {can("manager") && (
                    <Td className="whitespace-nowrap">
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => setEditing(v)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="outline" className="text-[var(--rose)]" onClick={() => setDel(v)}>
                          Delete
                        </Button>
                      </div>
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
        confirmLabel="Delete Vendor"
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
  const [f, setF] = useState<Record<(typeof fields)[number], string>>(
    () => Object.fromEntries(fields.map((k) => [k, vendor?.[k] ?? ""])) as Record<(typeof fields)[number], string>,
  );
  const set = (k: (typeof fields)[number]) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = useAction(() => (vendor ? api.put(`/vendors/${vendor.id}`, f) : api.post("/vendors", f)), { ok: "Vendor saved.", onDone: onClose });
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={vendor ? `Edit Vendor — ${vendor.name}` : "Add New Vendor"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" form="vendorform" loading={save.isPending}>
            Save Vendor
          </Button>
        </>
      }
    >
      <form id="vendorform" onSubmit={(e) => (e.preventDefault(), save.mutate(undefined))} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Vendor Name *" className="sm:col-span-2">
          <Input value={f.name} onChange={set("name")} required />
        </Field>
        <Field label="Contact Person">
          <Input value={f.contact_person} onChange={set("contact_person")} />
        </Field>
        <Field label="Mobile">
          <Input type="tel" value={f.mobile} onChange={set("mobile")} />
        </Field>
        <Field label="Email">
          <Input type="email" value={f.email} onChange={set("email")} />
        </Field>
        <Field label="GSTIN">
          <Input value={f.gstin} onChange={set("gstin")} className="uppercase" />
        </Field>
        <Field label="Address" className="sm:col-span-2">
          <Textarea value={f.address} onChange={set("address")} rows={2} />
        </Field>
        <Field label="Items Supplied" className="sm:col-span-2">
          <Input value={f.items_supplied} onChange={set("items_supplied")} placeholder="e.g. SMA connectors, RF cables" />
        </Field>
        <Field label="Remarks" className="sm:col-span-2">
          <Input value={f.remarks} onChange={set("remarks")} />
        </Field>
        <div className="sm:col-span-2">
          <ErrorBox error={save.error} />
        </div>
      </form>
    </Modal>
  );
}
