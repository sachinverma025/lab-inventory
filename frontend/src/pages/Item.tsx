import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { photoForm } from "../lib/image";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import { useToast } from "../lib/toast";
import type { Item, ItemHistory } from "../lib/types";
import { date, money, num } from "../lib/format";
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Spinner, Stat, StatusBadge, Table, Td, Th } from "../components/ui";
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
  const upload = useAction(async (file: File) => api.upload<Item>(`${path}/photo`, await photoForm(file)), { ok: "Photo saved." });
  const pasteUpload = useAction(async (file: File) => api.upload<Item>(`${path}/photo`, await photoForm(file)), { ok: "Photo pasted." });
  const removePhoto = useAction(() => api.del<Item>(`${path}/photo`), { ok: "Photo removed." });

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
      pasteRef.current(file);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isManager, toast]);

  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error} />;
  const { item, transactions, boms } = data;

  return (
    <>
      <Card
        className="mb-4"
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[16px] font-extrabold text-[var(--primary)]">{item.item_code}</span>
            <span>— {item.item_name}</span>
            {item.is_active ? <StatusBadge status={item.stock_status} /> : <Badge>RETIRED</Badge>}
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-1.5">
            {can("operator") && item.is_active && (
              <>
                <Button size="sm" variant="emerald" onClick={() => setEntry("IN")}>
                  + Stock IN
                </Button>
                <Button size="sm" variant="rose" onClick={() => setEntry("OUT")}>
                  - Stock OUT
                </Button>
              </>
            )}
            {can("manager") && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                Edit Item
              </Button>
            )}
            <Link to={`/labels?codes=${encodeURIComponent(item.item_code)}`}>
              <Button size="sm" variant="outline">
                Print Label
              </Button>
            </Link>
            {can("manager") && (
              <Button size="sm" variant="outline" className={item.is_active ? "text-[var(--rose)]" : ""} onClick={() => setConfirmRetire(true)}>
                {item.is_active ? "Retire" : "Restore"}
              </Button>
            )}
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat
            label="In Stock"
            value={`${num(item.current_stock)} ${item.unit}`}
            tone={item.stock_status === "IN STOCK" ? "good" : item.stock_status === "LOW STOCK" ? "warn" : "bad"}
          />
          <Stat label="Total IN" value={num(item.total_in)} sub={`Opening ${num(item.opening_stock)}`} />
          <Stat label="Total OUT" value={num(item.total_out)} />
          <Stat
            label="Needed for Plan"
            value={num(item.total_required)}
            tone={item.shortage > 0 ? "bad" : "default"}
            sub={item.shortage > 0 ? `Short by ${num(item.shortage)}` : "Covered"}
          />
        </div>
      </Card>

      <div className="grid gap-[14px] lg:grid-cols-[1fr_20rem]">
        <div className="space-y-4">
          <Card title="Item Specifications">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px] md:grid-cols-3">
              {[
                ["Category", `${item.category_code} · ${item.category_name}`],
                ["Mfr Part No.", item.mfr_part_no || "-"],
                ["Lab Location", item.lab_location || "-"],
                ["Unit Price", money(item.unit_price)],
                ["Stock Value", money(item.stock_value)],
                ["Minimum Stock", num(item.min_stock)],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-[11.5px] font-semibold text-[var(--muted)]">{k}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ))}
              {item.remarks && (
                <div className="col-span-full">
                  <dt className="text-[11.5px] font-semibold text-[var(--muted)]">Remarks</dt>
                  <dd className="whitespace-pre-wrap">{item.remarks}</dd>
                </div>
              )}
            </dl>
            {boms.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                <span className="text-[12px] font-semibold text-[var(--muted)]">Used In BOMs:</span>
                {boms.map((b) => (
                  <Badge key={b.name} tone="blue">
                    {b.name} × {num(b.qty_per_unit)}
                  </Badge>
                ))}
              </div>
            )}
          </Card>

          <Card title={`Transaction History (${transactions.length})`}>
            {transactions.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Type</Th>
                    <Th className="text-right">Qty</Th>
                    <Th className="text-right">Rate</Th>
                    <Th>CRPA / Project</Th>
                    <Th>From / To</Th>
                    <Th>Purpose</Th>
                    <Th>Entered By</Th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((t) => (
                    <tr key={t.id} className="hover:bg-[#2563eb]/[0.04]">
                      <Td className="whitespace-nowrap font-mono">{date(t.tx_date)}</Td>
                      <Td><StatusBadge status={t.tx_type} /></Td>
                      <Td className="text-right font-bold">{num(t.quantity)}</Td>
                      <Td className="text-right">{t.unit_price ? money(t.unit_price) : "-"}</Td>
                      <Td>{t.project || "-"}</Td>
                      <Td className="max-w-[10rem] truncate">{t.party || "-"}</Td>
                      <Td className="max-w-[16rem] truncate">{t.purpose || "-"}</Td>
                      <Td className="whitespace-nowrap">{t.entered_by || "-"}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <Empty title="No entries yet" />
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card
            title="Item Photo"
            actions={
              can("manager") &&
              item.photo_url && (
                <Button size="sm" variant="rose" loading={removePhoto.isPending} onClick={() => removePhoto.mutate(undefined)}>
                  Remove
                </Button>
              )
            }
          >
            {item.photo_url ? (
              <img
                src={item.photo_url}
                alt={item.item_name}
                className="w-full rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)] object-contain"
              />
            ) : (
              <div className="flex aspect-square flex-col items-center justify-center rounded-[10px] border border-dashed border-[var(--border)] bg-[var(--surface-2)] text-[12px] text-[var(--muted)]">
                No photo uploaded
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
                <Button variant="primary" className="mt-3 w-full" loading={upload.isPending || pasteUpload.isPending} onClick={() => fileRef.current?.click()}>
                  {item.photo_url ? "Change Photo" : "Choose / Take Photo"}
                </Button>
                <p className="mt-2 text-center text-[11.5px] text-[var(--muted)]">
                  On a phone this opens the camera. On PC you can press <strong>Ctrl+V</strong> to paste an image.
                </p>
              </>
            )}
          </Card>

          <Card title="QR Code">
            <div className="flex flex-col items-center gap-2">
              <div className="rounded-[8px] border border-[var(--border)] bg-white p-2">
                <QR text={itemUrl(item.item_code)} size={160} />
              </div>
              <p className="text-center text-[11.5px] text-[var(--muted)]">Scan with any phone camera to open this item.</p>
            </div>
          </Card>
        </div>
      </div>

      {entry && <TxForm open initialType={entry} initialItem={item.item_code} onClose={() => setEntry(null)} />}
      {editing && <ItemForm item={item} onClose={() => setEditing(false)} />}
      <Confirm
        open={confirmRetire}
        title={item.is_active ? `Retire ${item.item_code}?` : `Restore ${item.item_code}?`}
        confirmLabel={item.is_active ? "Retire Item" : "Restore Item"}
        danger={item.is_active}
        loading={retire.isPending}
        onClose={() => setConfirmRetire(false)}
        onConfirm={() => retire.mutate(undefined)}
        body={
          item.is_active
            ? "It disappears from active lists and pickers, but its history stays and the code is never reused."
            : "It will show up in active lists and pickers again."
        }
      />
    </>
  );
}
