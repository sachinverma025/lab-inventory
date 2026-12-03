import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { ArchiveRestore, Archive, ArrowDownToLine, ArrowUpFromLine, Camera, ImageOff, Pencil, Printer, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import { useToast } from "../lib/toast";
import type { Item, ItemHistory } from "../lib/types";
import { date, money, num } from "../lib/format";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, PageHeader, Spinner, Stat, StatusBadge, Table, Td, Th } from "../components/ui";
import { QR, itemUrl } from "../components/QR";
import { TxForm } from "./Transactions";
import { ItemForm } from "./Inventory";

export function ItemPage() {
  const { code = "" } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const { data, isLoading, error } = useQuery({ queryKey: ["item", code], queryFn: () => api.get<ItemHistory>(`/items/${encodeURIComponent(code)}`) });
  const [entry, setEntry] = useState<"IN" | "OUT" | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmRetire, setConfirmRetire] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const path = `/items/${encodeURIComponent(code)}`;
  const retire = useAction(() => api.post<Item>(`${path}/${data?.item.is_active ? "retire" : "restore"}`), {
    ok: (i) => (i.is_active ? "Item restored." : "Item retired. Its history is kept and its code won't be reused."),
    onDone: () => setConfirmRetire(false),
  });
  const upload = useAction((file: File) => {
    const form = new FormData();
    form.append("file", file);
    return api.upload<Item>(`${path}/photo`, form);
  }, { ok: "Photo saved." });
  const pasteUpload = useAction((dataUrl: string) => api.post<Item>(`${path}/photo-data`, { data_url: dataUrl }), { ok: "Photo pasted." });
  const removePhoto = useAction(() => api.del<Item>(`${path}/photo`), { ok: "Photo removed." });

  // Ctrl+V a screenshot / copied image anywhere on this page = set it as the item photo (like the old app).
  // The handler reads the latest mutate function through a ref, so it's registered only once.
  const isManager = can("manager");
  const pasteRef = useRef(pasteUpload.mutate);
  pasteRef.current = pasteUpload.mutate;
  useEffect(() => {
    if (!isManager) return;
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea")) return;
      const file = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith("image/"))?.getAsFile();
      if (!file) return;
      e.preventDefault();
      const reader = new FileReader();
      reader.onload = () => pasteRef.current(String(reader.result));
      reader.onerror = () => toast("Couldn't read the pasted image.", "error");
      reader.readAsDataURL(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isManager, toast]);

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const { item, transactions, boms } = data;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-brand-600">{item.item_code}</span>
            {item.is_active ? <StatusBadge status={item.stock_status} /> : <Badge>RETIRED</Badge>}
          </span>
        }
        subtitle={item.item_name}
        actions={
          <>
            {can("operator") && item.is_active && (
              <>
                <Button icon={<ArrowDownToLine className="h-4 w-4" />} onClick={() => setEntry("IN")}>IN</Button>
                <Button variant="primary" icon={<ArrowUpFromLine className="h-4 w-4" />} onClick={() => setEntry("OUT")}>OUT</Button>
              </>
            )}
            {can("manager") && <Button icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)}>Edit</Button>}
            <Link to={`/labels?codes=${encodeURIComponent(item.item_code)}`}><Button icon={<Printer className="h-4 w-4" />}>Label</Button></Link>
            {can("manager") && (
              <Button variant="ghost" icon={item.is_active ? <Archive className="h-4 w-4" /> : <ArchiveRestore className="h-4 w-4" />} onClick={() => setConfirmRetire(true)}>
                {item.is_active ? "Retire" : "Restore"}
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_20rem]">
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="In stock" value={`${num(item.current_stock)} ${item.unit}`} tone={item.stock_status === "IN STOCK" ? "good" : item.stock_status === "LOW STOCK" ? "warn" : "bad"} />
            <Stat label="Total IN" value={num(item.total_in)} sub={`Opening ${num(item.opening_stock)}`} />
            <Stat label="Total OUT" value={num(item.total_out)} />
            <Stat label="Needed for plan" value={num(item.total_required)} tone={item.shortage > 0 ? "bad" : "default"} sub={item.shortage > 0 ? `Short by ${num(item.shortage)}` : "Covered"} />
          </div>

          <Card title="Details">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm md:grid-cols-3">
              {[
                ["Category", `${item.category_code} · ${item.category_name}`],
                ["Mfr part no.", item.mfr_part_no || "—"],
                ["Location", item.lab_location || "—"],
                ["Unit price", money(item.unit_price)],
                ["Stock value", money(item.stock_value)],
                ["Minimum stock", num(item.min_stock)],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-slate-500">{k}</dt>
                  <dd className="font-medium">{v}</dd>
                </div>
              ))}
              {item.remarks && (
                <div className="col-span-full">
                  <dt className="text-xs text-slate-500">Remarks</dt>
                  <dd className="whitespace-pre-wrap">{item.remarks}</dd>
                </div>
              )}
            </dl>
            {boms.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                <span className="text-xs text-slate-500">Used in:</span>
                {boms.map((b) => <Badge key={b.name} tone="purple">{b.name} × {num(b.qty_per_unit)}</Badge>)}
              </div>
            )}
          </Card>

          <Card title={`History (${transactions.length})`} padded={false}>
            {transactions.length ? (
              <Table>
                <thead>
                  <tr><Th>Date</Th><Th>Type</Th><Th className="text-right">Qty</Th><Th className="text-right">Rate</Th><Th>Project</Th><Th>From / To</Th><Th>Purpose</Th><Th>By</Th></tr>
                </thead>
                <tbody>
                  {transactions.map((t) => (
                    <tr key={t.id}>
                      <Td className="whitespace-nowrap">{date(t.tx_date)}</Td>
                      <Td><StatusBadge status={t.tx_type} /></Td>
                      <Td className="text-right font-medium">{num(t.quantity)}</Td>
                      <Td className="text-right">{t.unit_price ? money(t.unit_price) : "—"}</Td>
                      <Td>{t.project}</Td>
                      <Td className="max-w-[10rem] truncate">{t.party}</Td>
                      <Td className="max-w-[16rem] truncate">{t.purpose}</Td>
                      <Td className="whitespace-nowrap">{t.entered_by}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <Empty title="No entries yet" />
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card title="Photo" actions={can("manager") && item.photo_url && <Button size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} loading={removePhoto.isPending} onClick={() => removePhoto.mutate(undefined)}>Remove</Button>}>
            {item.photo_url ? (
              <img src={item.photo_url} alt={item.item_name} className="w-full rounded-lg object-contain" />
            ) : (
              <div className="flex aspect-square flex-col items-center justify-center rounded-lg bg-slate-100 text-slate-400 dark:bg-slate-800">
                <ImageOff className="mb-2 h-8 w-8" />
                <span className="text-xs">No photo</span>
              </div>
            )}
            {can("manager") && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) upload.mutate(f);
                    e.target.value = "";
                  }}
                />
                <Button className="mt-3 w-full" icon={<Camera className="h-4 w-4" />} loading={upload.isPending || pasteUpload.isPending} onClick={() => fileRef.current?.click()}>
                  {item.photo_url ? "Replace photo" : "Add photo"}
                </Button>
                <p className="mt-2 text-center text-xs text-slate-500">On a phone this opens the camera. On a PC you can also press Ctrl+V to paste an image.</p>
              </>
            )}
          </Card>
          <Card title="QR code">
            <div className="flex flex-col items-center gap-2">
              <QR text={itemUrl(item.item_code)} size={160} />
              <p className="text-center text-xs text-slate-500">Scan with any phone camera to open this item.</p>
            </div>
          </Card>
        </div>
      </div>

      {entry && <TxForm open initialType={entry} initialItem={item.item_code} onClose={() => setEntry(null)} />}
      {editing && <ItemForm item={item} onClose={() => setEditing(false)} />}
      <Confirm
        open={confirmRetire}
        title={item.is_active ? `Retire ${item.item_code}?` : `Restore ${item.item_code}?`}
        confirmLabel={item.is_active ? "Retire item" : "Restore item"}
        danger={item.is_active}
        loading={retire.isPending}
        onClose={() => setConfirmRetire(false)}
        onConfirm={() => retire.mutate(undefined)}
        body={item.is_active ? "It disappears from lists and pickers, but its history stays and the code is never given to a new item. You can restore it any time." : "It will show up in lists and pickers again."}
      />
    </>
  );
}
