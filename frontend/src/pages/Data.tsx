import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, HardDriveDownload, RotateCcw, Trash2, Upload } from "lucide-react";
import { api, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { BackupInfo, ImportReport, LegacyReport } from "../lib/types";
import { bytes, dateTime, num } from "../lib/format";
import { Badge, Button, Card, Checkbox, Confirm, Empty, ErrorBox, PageHeader, Spinner, Table, Td, Th } from "../components/ui";

export function DataPage() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Import / export" subtitle="Excel in and out, backups, and moving data over from the old desktop app" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Export">
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">The Excel file has the same sheets as the old app (Dashboard, Inventory, one sheet per BOM, Shortage List, Transactions, Item Coding) plus Vendors and Purchase Orders.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => download("/export/xlsx")}>Full Excel workbook</Button>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/csv/inventory")}>Inventory CSV</Button>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/csv/transactions")}>Transactions CSV</Button>
            <Button icon={<Download className="h-4 w-4" />} onClick={() => download("/export/csv/shortages")}>Shortages CSV</Button>
          </div>
        </Card>
        {can("manager") ? <ImportCard /> : <Card title="Import"><p className="text-sm text-slate-500">Importing needs the manager role.</p></Card>}
        {can("admin") && <LegacyCard />}
        {can("admin") && <BackupsCard />}
      </div>
    </>
  );
}

function FilePick({ accept, label, onFile, disabled }: { accept: string; label: string; onFile: (f: File) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept={accept} className="hidden" onChange={(e) => (e.target.files?.[0] && onFile(e.target.files[0]), (e.target.value = ""))} />
      <Button icon={<Upload className="h-4 w-4" />} disabled={disabled} onClick={() => ref.current?.click()}>{label}</Button>
    </>
  );
}

function Report({ r }: { r: ImportReport }) {
  return (
    <div className="mt-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
      <div className="mb-2 font-medium">{r.dry_run ? "Preview: nothing has been saved yet" : "Import finished"}</div>
      <ul className="grid grid-cols-2 gap-1">
        <li>New items: <b>{num(r.items_added)}</b></li>
        <li>Updated items: <b>{num(r.items_updated)}</b></li>
        <li>New entries: <b>{num(r.transactions_added)}</b></li>
        <li>Duplicates skipped: <b>{num(r.transactions_skipped_duplicate)}</b></li>
      </ul>
      {(r.boms_created.length > 0 || r.categories_created.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {r.boms_created.map((b) => <Badge key={b} tone="purple">new BOM {b}</Badge>)}
          {r.categories_created.map((c) => <Badge key={c} tone="blue">new category {c}</Badge>)}
        </div>
      )}
      {r.errors.length > 0 && (
        <details className="mt-2" open={r.errors.length < 6}>
          <summary className="cursor-pointer text-amber-700 dark:text-amber-400">{r.errors.length} row{r.errors.length === 1 ? "" : "s"} skipped</summary>
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5 text-xs">
            {r.errors.map((e, i) => (
              <li key={i}>
                {typeof e === "string" ? e : `${e.sheet} row ${e.row}: ${e.error}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * Two-step import: upload -> see a preview of what would change -> confirm.
 * The server makes a backup right before a real import.
 */
function ImportCard() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportReport | null>(null);
  const [done, setDone] = useState<ImportReport | null>(null);
  const send = (dry: boolean) => {
    const form = new FormData();
    form.append("file", file!);
    form.append("dry_run", dry ? "true" : "false");
    return api.upload<ImportReport>("/import", form);
  };
  const check = useAction(() => send(true), { onDone: (r) => (setPreview(r), setDone(null)) });
  const run = useAction(() => send(false), { ok: "Import saved.", onDone: (r) => (setDone(r), setPreview(null), setFile(null)) });

  return (
    <Card title="Import from Excel / CSV" actions={<Button size="sm" variant="ghost" icon={<Download className="h-3.5 w-3.5" />} onClick={() => download("/import/template")}>Template</Button>}>
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">Works with the old app's export, this app's export or the template. “Qty per &lt;BOM&gt;” columns create BOMs. Repeat imports don't duplicate entries.</p>
      <div className="flex flex-wrap items-center gap-2">
        <FilePick accept=".xlsx,.csv" label={file ? "Choose another file" : "Choose file"} onFile={(f) => (setFile(f), setPreview(null), setDone(null))} />
        {file && <span className="text-sm">{file.name} <span className="text-slate-500">({bytes(file.size)})</span></span>}
      </div>
      {file && !preview && <Button className="mt-3" variant="primary" loading={check.isPending} onClick={() => check.mutate(undefined)}>Check file</Button>}
      {preview && (
        <>
          <Report r={preview} />
          <div className="mt-3 flex gap-2">
            <Button onClick={() => (setPreview(null), setFile(null))}>Cancel</Button>
            <Button variant="primary" loading={run.isPending} disabled={!preview.items_added && !preview.items_updated && !preview.transactions_added} onClick={() => run.mutate(undefined)}>Import now</Button>
          </div>
        </>
      )}
      {done && <Report r={done} />}
      <div className="mt-2"><ErrorBox error={check.error || run.error} /></div>
    </Card>
  );
}

/** Brings over everything from the old Tkinter app: its lab_inventory.db, or a zip of its data folder (with photos). */
function LegacyCard() {
  const [file, setFile] = useState<File | null>(null);
  const [replace, setReplace] = useState(false);
  const [result, setResult] = useState<LegacyReport | null>(null);
  const run = useAction(
    () => {
      const form = new FormData();
      form.append("file", file!);
      form.append("replace", replace ? "true" : "false");
      return api.upload<LegacyReport>("/legacy-import", form);
    },
    { ok: "Old app data imported.", onDone: (r) => (setResult(r), setFile(null)) },
  );
  return (
    <Card title="Old desktop app data">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
        Upload <code>lab_inventory.db</code> from the old app's <code>data</code> folder, or zip the whole <code>data</code> folder to bring photos too. The file is only read, never run.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <FilePick accept=".db,.sqlite,.sqlite3,.zip" label={file ? "Choose another" : "Choose .db or .zip"} onFile={(f) => (setFile(f), setResult(null))} />
        {file && <span className="text-sm">{file.name} <span className="text-slate-500">({bytes(file.size)})</span></span>}
      </div>
      {file && (
        <div className="mt-3 space-y-3">
          <Checkbox label="Replace everything that's in this app now (a backup is taken first)" checked={replace} onChange={setReplace} />
          <Button variant="primary" loading={run.isPending} onClick={() => run.mutate(undefined)}>Import old data</Button>
        </div>
      )}
      {result && (
        <div className="mt-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
          <div className="mb-1 font-medium">Imported</div>
          <div className="flex flex-wrap gap-1">{Object.entries(result.imported).map(([k, v]) => <Badge key={k} tone="green">{num(v)} {k.replace(/_/g, " ")}</Badge>)}</div>
          {result.old_staff_names.length > 0 && <p className="mt-2">Staff names from the old app: <b>{result.old_staff_names.join(", ")}</b>. Their past entries keep these names. Create user accounts for them on the Users page.</p>}
          {result.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs text-amber-700 dark:text-amber-400">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>}
        </div>
      )}
      <div className="mt-2"><ErrorBox error={run.error} /></div>
    </Card>
  );
}

function BackupsCard() {
  const { data, isLoading } = useQuery({ queryKey: ["backups"], queryFn: () => api.get<{ backups: BackupInfo[]; auto_backup_hours: number; keep_backups: number }>("/backups") });
  const [restore, setRestore] = useState<BackupInfo | null>(null);
  const [del, setDel] = useState<BackupInfo | null>(null);
  const [upload, setUpload] = useState<File | null>(null);
  const make = useAction(() => api.post<BackupInfo>("/backups"), { ok: (b) => `Backup ${b.name} created.` });
  const doRestore = useAction(() => api.post(`/backups/${restore!.name}/restore`), { ok: "Restored. A safety backup of the previous state was taken first.", onDone: () => setRestore(null) });
  const doDelete = useAction(() => api.del(`/backups/${del!.name}`), { ok: "Backup deleted.", onDone: () => setDel(null) });
  const doUpload = useAction(
    () => {
      const form = new FormData();
      form.append("file", upload!);
      return api.upload("/backups/upload-restore", form);
    },
    { ok: "Restored from the uploaded backup.", onDone: () => setUpload(null) },
  );

  return (
    <Card
      title="Backups"
      className="lg:col-span-2"
      padded={false}
      actions={
        <>
          <FilePick accept=".zip" label="Restore from file" onFile={setUpload} />
          <Button variant="primary" icon={<HardDriveDownload className="h-4 w-4" />} loading={make.isPending} onClick={() => make.mutate(undefined)}>Back up now</Button>
        </>
      }
    >
      <p className="px-4 pt-3 text-sm text-slate-600 dark:text-slate-300">
        {data?.auto_backup_hours ? `Automatic backup every ${data.auto_backup_hours} h, keeping the last ${data.keep_backups}. ` : "Automatic backups are off. "}
        A backup holds all items, entries, BOMs, POs and photos (not passwords). Download one now and then and keep it off this computer.
      </p>
      {isLoading ? (
        <Spinner />
      ) : !data?.backups.length ? (
        <Empty title="No backups yet" />
      ) : (
        <Table className="mt-2">
          <thead><tr><Th>Backup</Th><Th>Created</Th><Th className="text-right">Size</Th><Th /></tr></thead>
          <tbody>
            {data.backups.map((b) => (
              <tr key={b.name}>
                <Td className="font-mono text-xs">{b.name}</Td>
                <Td>{dateTime(b.created_at)}</Td>
                <Td className="text-right">{bytes(b.size)}</Td>
                <Td className="whitespace-nowrap text-right">
                  <Button size="sm" variant="ghost" icon={<Download className="h-3.5 w-3.5" />} onClick={() => download(`/backups/${b.name}`)}>Download</Button>
                  <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setRestore(b)}>Restore</Button>
                  <button onClick={() => setDel(b)} className="p-1 text-slate-400 hover:text-red-600" aria-label="Delete backup"><Trash2 className="h-4 w-4" /></button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Confirm
        open={!!restore}
        danger
        title="Restore this backup?"
        confirmLabel="Restore"
        loading={doRestore.isPending}
        onClose={() => setRestore(null)}
        onConfirm={() => doRestore.mutate(undefined)}
        body={<>All current data is replaced by <b>{restore?.name}</b>. User accounts are kept. A safety backup of the current state is taken first, so you can undo this.</>}
      />
      <Confirm
        open={!!upload}
        danger
        title="Restore from uploaded file?"
        confirmLabel="Restore"
        loading={doUpload.isPending}
        onClose={() => setUpload(null)}
        onConfirm={() => doUpload.mutate(undefined)}
        body={<>All current data is replaced by <b>{upload?.name}</b>. User accounts are kept, and a safety backup is taken first.</>}
      />
      <Confirm open={!!del} danger title="Delete this backup?" confirmLabel="Delete" loading={doDelete.isPending} onClose={() => setDel(null)} onConfirm={() => doDelete.mutate(undefined)} body={<>{del?.name} will be deleted for good.</>} />
      <div className="px-4 pb-3"><ErrorBox error={doRestore.error || doUpload.error} /></div>
    </Card>
  );
}
