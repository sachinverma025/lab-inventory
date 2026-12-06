import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { AuthProvider } from "./lib/auth";
import { GlobalSearchProvider } from "./lib/search";
import { ToastProvider } from "./lib/toast";
import { ApiError } from "./lib/api";
import { ErrorBoundary, reloadOnceForStaleFiles } from "./components/ErrorBoundary";
import { ChristmasMark } from "./components/ChristmasMark";
import "./index.css";

// React Query caches API data and refetches when you come back to the tab,
// so two people working at once see each other's changes without a reload.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      // Don't hammer the server retrying things that will never work (401/403/404).
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

// A new deploy can leave a browser holding old file names. Vite fires this when
// a lazy-loaded file is gone: reload once to pick up the new version.
window.addEventListener("vite:preloadError", (e) => {
  if (reloadOnceForStaleFiles()) e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ToastProvider>
          <AuthProvider>
            <GlobalSearchProvider>
              <App />
            </GlobalSearchProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
    <ChristmasMark />
    </ErrorBoundary>
  </React.StrictMode>,
);
