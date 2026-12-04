import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, download } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import type { BackupInfo, ImportReport, LegacyReport } from "../lib/types";
import { bytes, dateTime, num } from "../lib/format";
import { Badge, Button, Card, Checkbox, Confirm, ErrorBox, Spinner, Table, Td, Th } from "../components/ui";

export function DataPage() {
  const { can } = useAuth();
  return (
    <div className="grid grid-cols-1 gap-[14px] lg:grid-cols-2">
      <Card title="Excel (.xlsx) & CSV Export">
        <p className="text-[13px] text-[var(--muted)]">
          Export your entire lab inventory, all CRPA BOMs, Shortage List, Transactions, Coding System, Vendors, and Purchase Orders into a multi-sheet Excel workbook.
        </p>
        <div className="mt-3 flex flex-wrap gap-2.5">
          <Button variant="primary" onClick={() => download("/export/xlsx")}>
            &#8681; Export Full Excel (.xlsx)
          </Button>
          <Button variant="outline" onClick={() => download("/export/csv/inventory")}>
            &#8681; Inventory CSV
          </Button>
          <Button variant="outline" onClick={() => download("/export/csv/transactions")}>
            &#8681; Transactions CSV
          </Button>
          <Button variant="outline" onClick={() => download("/export/csv/shortages")}>
            &#8681; Shortages CSV
          </Button>
        </div>
      </Card>

      {can("manager") ? (
        <ImportCard />
      ) : (
        <Card title="Import CSV / Excel (.xlsx)">
          <p className="text-[13px] text-[var(--muted)]">Importing needs the manager role.</p>
        </Card>
      )}

      {can("admin") && <LegacyCard />}
      {can("admin") && <BackupsCard />}
    </div>
  );
}

function FilePick({
  accept,
  label,
  variant = "outline",
  onFile,
  disabled,
}: {
  accept: string;
  label: string;
  variant?: "primary" | "emerald" | "outline";
  onFile: (f: File) => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => (e.target.files?.[0] && onFile(e.target.files[0]), (e.target.value = ""))}
      />
      <Button variant={variant} disabled={disabled} onClick={() => ref.current?.click()}>
        {label}
      </Button>
    </>
  );
}

function Report({ r }: { r: ImportReport }) {
  return (
    <div className="mt-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[13px]">
      <div className="mb-1.5 font-bold">{r.dry_run ? "Dry-Run Preview (nothing saved yet)" : "Import Finished"}</div>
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
          <summary className="cursor-pointer text-[var(--amber)]">{r.errors.length} row(s) skipped</summary>
          <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5 text-[12px]">
            {r.errors.map((e, i) => (
              <li key={i}>{typeof e === "string" ? e : `${e.sheet} row ${e.row}: ${e.error}`}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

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
    <Card
      title="Import CSV / Excel (.xlsx)"
      actions={
        <Button size="sm" variant="outline" onClick={() => download("/import/template")}>
          &#8681; Template
        </Button>
      }
    >
      <p className="mb-3 text-[13px] text-[var(--muted)]">
        Works with the old app&apos;s export, this app&apos;s export, or the template. Repeat imports never duplicate entries.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <FilePick
          accept=".xlsx,.csv"
          variant="emerald"
          label={file ? "Choose Another File" : "⇧ Import CSV / Excel (.xlsx)"}
          onFile={(f) => (setFile(f), setPreview(null), setDone(null))}
        />
        {file && (
          <span className="text-[13px]">
            {file.name} <span className="text-[var(--muted)]">({bytes(file.size)})</span>
          </span>
        )}
      </div>
      {file && !preview && (
        <Button className="mt-3" variant="primary" loading={check.isPending} onClick={() => check.mutate(undefined)}>
          Check File (Dry Run)
        </Button>
      )}
      {preview && (
        <>
          <Report r={preview} />
          <div className="mt-3 flex gap-2">
            <Button onClick={() => (setPreview(null), setFile(null))}>Cancel</Button>
            <Button
              variant="primary"
              loading={run.isPending}
              disabled={!preview.items_added && !preview.items_updated && !preview.transactions_added}
              onClick={() => run.mutate(undefined)}
            >
              Confirm Import
            </Button>
          </div>
        </>
      )}
      {done && <Report r={done} />}
      <div className="mt-2"><ErrorBox error={check.error || run.error} /></div>
    </Card>
  );
}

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
    <Card title="Bring Over Data from Old App (.db / .zip)" className="lg:col-span-2">
      <p className="mb-3 text-[13px] text-[var(--muted)]">
        Upload <code className="font-mono">lab_inventory.db</code> from the old app&apos;s <code className="font-mono">data</code> folder, or zip the whole <code className="font-mono">data</code> folder to include photos.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <FilePick accept=".db,.sqlite,.sqlite3,.zip" label={file ? "Choose Another" : "Choose .db or .zip"} onFile={(f) => (setFile(f), setResult(null))} />
        {file && (
          <span className="text-[13px]">
            {file.name} <span className="text-[var(--muted)]">({bytes(file.size)})</span>
          </span>
        )}
      </div>
      {file && (
        <div className="mt-3 space-y-3">
          <Checkbox label="Replace everything in this app now (a safety backup is taken first)" checked={replace} onChange={setReplace} />
          <Button variant="primary" loading={run.isPending} onClick={() => run.mutate(undefined)}>
            Import Old Data
          </Button>
        </div>
      )}
      {result && (
        <div className="mt-3 rounded-[8px] border border-[var(--border)] bg-[var(--surface-2)] p-3 text-[13px]">
          <div className="mb-1.5 font-bold">Imported</div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(result.imported).map(([k, v]) => (
              <Badge key={k} tone="green">
                {num(v)} {k.replace(/_/g, " ")}
              </Badge>
            ))}
          </div>
          {result.old_staff_names.length > 0 && (
            <p className="mt-2">
              Staff names from the old app: <b>{result.old_staff_names.join(", ")}</b>. Past entries keep these names; you can create user accounts for them on Users &amp; Roles.
            </p>
          )}
          {result.warnings.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-[12px] text-[var(--amber)]">
              {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
            </ul>
          )}
        </div>
      )}
      <div className="mt-2"><ErrorBox error={run.error} /></div>
    </Card>
  );
}

function BackupsCard() {
  const { data, isLoading } = useQuery({
    queryKey: ["backups"],
    queryFn: () => api.get<{ backups: BackupInfo[]; auto_backup_hours: number; keep_backups: number }>("/backups"),
  });
  const [restore, setRestore] = useState<BackupInfo | null>(null);
  const [del, setDel] = useState<BackupInfo | null>(null);
  const [upload, setUpload] = useState<File | null>(null);
  const make = useAction(() => api.post<BackupInfo>("/backups"), { ok: (b) => `Backup ${b.name} created.` });
  const doRestore = useAction(() => api.post(`/backups/${restore!.name}/restore`), {
    ok: "Restored. A safety backup of the previous state was taken first.",
    onDone: () => setRestore(null),
  });
  const doDelete = useAction(() => api.del(`/backups/${del!.name}`), { ok: "Backup deleted.", onDone: () => setDel(null) });
  const doUpload = useAction(
    () => {
      const form = new FormData();
      form.append("file", upload!);
      return api.upload("/backups/upload-restore", form);
    },
    { ok: "Restored from uploaded backup.", onDone: () => setUpload(null) },
  );

  return (
    <Card
      title="Database & Photo Backups"
      className="lg:col-span-2"
      actions={
        <>
          <FilePick accept=".zip" label="Restore from .zip" onFile={setUpload} />
          <Button variant="outline" size="sm" loading={make.isPending} onClick={() => make.mutate(undefined)}>
            + Create Backup Now
          </Button>
        </>
      }
    >
      <p className="mb-3 text-[13px] text-[var(--muted)]">
        {data?.auto_backup_hours ? `Automatic backup every ${data.auto_backup_hours} h, keeping the last ${data.keep_backups}. ` : "Scheduled / manual backups. "}
        Each backup holds items, entries, BOMs, POs, vendors, and photos (not user passwords).
      </p>
      {isLoading ? (
        <Spinner />
      ) : !data?.backups.length ? (
        <div className="text-[13px] text-[var(--muted)]">No backups yet. Click &quot;+ Create Backup Now&quot; to snapshot your database.</div>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Backup File</Th>
              <Th>Created</Th>
              <Th className="text-right">Size</Th>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {data.backups.map((b) => (
              <tr key={b.name} className="hover:bg-[#2563eb]/[0.04]">
                <Td className="font-mono">{b.name}</Td>
                <Td className="whitespace-nowrap">{dateTime(b.created_at)}</Td>
                <Td className="text-right">{bytes(b.size)}</Td>
                <Td className="whitespace-nowrap">
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => download(`/backups/${b.name}`)}>
                      Download
                    </Button>
                    <Button size="sm" variant="emerald" onClick={() => setRestore(b)}>
                      Restore
                    </Button>
                    <Button size="sm" variant="outline" className="text-[var(--rose)]" onClick={() => setDel(b)}>
                      Delete
                    </Button>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Confirm
        open={!!restore}
        danger
        title={`Restore database from "${restore?.name}"?`}
        confirmLabel="Restore"
        loading={doRestore.isPending}
        onClose={() => setRestore(null)}
        onConfirm={() => doRestore.mutate(undefined)}
        body="All current data will be replaced by this backup (user accounts are kept). An automatic safety backup is created first."
      />
      <Confirm
        open={!!upload}
        danger
        title={`Restore from uploaded file "${upload?.name}"?`}
        confirmLabel="Restore"
        loading={doUpload.isPending}
        onClose={() => setUpload(null)}
        onConfirm={() => doUpload.mutate(undefined)}
        body="All current data will be replaced by this uploaded zip (user accounts are kept). A safety backup is taken first."
      />
      <Confirm
        open={!!del}
        danger
        title={`Delete backup "${del?.name}"?`}
        confirmLabel="Delete"
        loading={doDelete.isPending}
        onClose={() => setDel(null)}
        onConfirm={() => doDelete.mutate(undefined)}
        body="This backup file will be permanently removed."
      />
      <div className="mt-2"><ErrorBox error={doRestore.error || doUpload.error} /></div>
    </Card>
  );
}
