import { useEffect, useMemo, useState, type DragEvent } from "react";

/**
 * Drag & drop to reorder table rows (native HTML5 drag, no extra library).
 *
 * Rows only become draggable while the grip handle is pressed, so text
 * selection and inputs inside rows keep working. While the save request runs
 * the new order is shown straight away; if it fails, the old order comes back.
 */
export function useRowDrag<T>(rows: T[], keyOf: (row: T) => string, onReorder: (keys: string[]) => Promise<unknown>, enabled: boolean) {
  const [armed, setArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ key: string; after: boolean } | null>(null);
  const [local, setLocal] = useState<string[] | null>(null);

  // Fresh data from the server replaces the optimistic order.
  useEffect(() => setLocal(null), [rows]);

  const ordered = useMemo(() => {
    if (!local) return rows;
    const pos = new Map(local.map((k, i) => [k, i]));
    return [...rows].sort((a, b) => (pos.get(keyOf(a)) ?? 0) - (pos.get(keyOf(b)) ?? 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, local]);

  const reset = () => {
    setArmed(null);
    setDragging(null);
    setOver(null);
  };

  const commit = (keys: string[]) => {
    const before = ordered.map(keyOf);
    if (keys.join("\u0000") === before.join("\u0000")) return;
    setLocal(keys);
    onReorder(keys).catch(() => setLocal(null));
  };

  const drop = (targetKey: string, after: boolean) => {
    const from = dragging;
    reset();
    if (!from || from === targetKey) return;
    const keys = ordered.map(keyOf).filter((k) => k !== from);
    const at = keys.indexOf(targetKey);
    if (at < 0) return;
    keys.splice(after ? at + 1 : at, 0, from);
    commit(keys);
  };

  /** ▲/▼ buttons: move one row one step. */
  const step = (key: string, dir: -1 | 1) => {
    const keys = ordered.map(keyOf);
    const i = keys.indexOf(key);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    commit(keys);
  };

  const rowProps = (row: T) => {
    const key = keyOf(row);
    const isOver = over?.key === key && dragging !== key;
    return {
      draggable: enabled && armed === key,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", key);
        setDragging(key);
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!dragging) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const r = e.currentTarget.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        setOver((o) => (o?.key === key && o.after === after ? o : { key, after }));
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        const r = e.currentTarget.getBoundingClientRect();
        drop(key, e.clientY > r.top + r.height / 2);
      },
      onDragEnd: reset,
      dragClass: dragging === key ? "opacity-40" : isOver ? (over!.after ? "[&>td]:!border-b-2 [&>td]:!border-b-[var(--primary)]" : "[&>td]:!border-t-2 [&>td]:!border-t-[var(--primary)]") : "",
    };
  };

  const handleProps = (row: T) => {
    const key = keyOf(row);
    return {
      onPointerDown: () => enabled && setArmed(key),
      onPointerUp: () => setArmed(null),
      title: "Drag to move",
      "aria-label": `Drag ${key} to move`,
    };
  };

  return { ordered, rowProps, handleProps, step, busy: local !== null };
}
