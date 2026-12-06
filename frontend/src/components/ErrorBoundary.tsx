import { Component, type ErrorInfo, type ReactNode } from "react";

const CHUNK_ERROR = /Loading chunk|Loading CSS chunk|dynamically imported module|Importing a module script failed|error loading dynamically/i;
const RELOAD_KEY = "labinv-auto-reload";

/** Reload the page once (not in a loop) after a deploy left the browser with stale files. */
export function reloadOnceForStaleFiles(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // storage blocked: don't risk a reload loop
  }
  window.location.reload();
  return true;
}

/**
 * Without this, any error while drawing a page leaves a blank white screen.
 * Now the person sees what happened and can reload; a stale-files error after
 * an update reloads by itself once.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("App crashed:", error, info.componentStack);
    if (CHUNK_ERROR.test(String(error?.message || error))) reloadOnceForStaleFiles();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 16, background: "var(--bg, #f1f5f9)", color: "var(--text, #0f172a)" }}>
        <div style={{ maxWidth: 420, width: "100%", background: "var(--surface, #fff)", border: "1px solid var(--border, #e2e8f0)", borderRadius: 12, padding: 24, textAlign: "center" }}>
          <h1 style={{ margin: 0, fontSize: 18 }}>Something went wrong</h1>
          <p style={{ margin: "8px 0 16px", fontSize: 13, color: "var(--muted, #64748b)" }}>
            The page could not be shown. Reloading usually fixes it, especially right after an update.
          </p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
            <button onClick={() => window.location.reload()} style={{ padding: "8px 16px", borderRadius: 8, border: 0, background: "#2563eb", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
              Reload
            </button>
            <button onClick={() => (window.location.href = "/")} style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid var(--border, #e2e8f0)", background: "transparent", color: "inherit", fontWeight: 600, cursor: "pointer" }}>
              Go to Dashboard
            </button>
          </div>
          <details style={{ marginTop: 16, textAlign: "left", fontSize: 11.5, color: "var(--muted, #64748b)" }}>
            <summary style={{ cursor: "pointer" }}>Technical details</summary>
            <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", margin: "6px 0 0" }}>{String(error?.message || error)}</pre>
          </details>
        </div>
      </div>
    );
  }
}
