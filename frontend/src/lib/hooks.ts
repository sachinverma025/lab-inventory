import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { api } from "./api";
import { useToast } from "./toast";
import type { Coding, Item, Settings, Vendor } from "./types";

/** Data that many pages share. Cached for a short while so switching pages is instant. */
export const useItems = (includeRetired = false) =>
  useQuery({ queryKey: ["items", includeRetired], queryFn: () => api.get<Item[]>(`/items${includeRetired ? "?include_retired=true" : ""}`) });
export const useSettings = () => useQuery({ queryKey: ["settings"], queryFn: () => api.get<Settings>("/settings"), staleTime: 300_000 });
export const useCoding = () => useQuery({ queryKey: ["coding"], queryFn: () => api.get<Coding>("/coding") });
export const useVendors = () => useQuery({ queryKey: ["vendors"], queryFn: () => api.get<Vendor[]>("/vendors") });

/**
 * A write to the API. Stock changes ripple everywhere (dashboard, shortages,
 * BOM status, PO pending qty), so after any successful write we simply mark all
 * cached data stale; React Query refetches only what's on screen.
 */
export function useAction<TVars, TOut = unknown>(fn: (v: TVars) => Promise<TOut>, opts: { ok?: string | ((out: TOut) => string); onDone?: (out: TOut) => void; keep?: QueryKey } = {}) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (out) => {
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "auth-status" });
      const msg = typeof opts.ok === "function" ? opts.ok(out) : opts.ok;
      if (msg) toast(msg);
      opts.onDone?.(out);
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
}
