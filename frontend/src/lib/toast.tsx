import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { X } from "lucide-react";

type Kind = "ok" | "error" | "info";
interface Toast { id: number; kind: Kind; text: string }

const Ctx = createContext<(text: string, kind?: Kind) => void>(() => {});

/** Small pop-up messages, bottom-right, styled like the original desktop app's toast stack. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Kind = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 6500 : 3600);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="no-print fixed bottom-20 right-[18px] z-[200] flex w-[calc(100%-2.25rem)] max-w-sm flex-col gap-2 md:bottom-[18px]" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`flex items-start gap-2.5 rounded-lg border-l-4 bg-[#0f172a] px-3.5 py-2.5 text-[12.5px] font-medium text-white shadow-[0_10px_25px_rgba(0,0,0,0.25)] ${
              t.kind === "ok" ? "border-l-[#10b981]" : t.kind === "error" ? "border-l-[#ef4444]" : "border-l-[#3b82f6]"
            }`}
          >
            <span className="flex-1">{t.text}</span>
            <button aria-label="Dismiss" className="text-slate-400 hover:text-white" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
