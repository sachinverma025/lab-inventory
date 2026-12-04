import { createContext, useContext, useState, type ReactNode } from "react";

interface SearchValue {
  query: string;
  setQuery: (q: string) => void;
}

const Ctx = createContext<SearchValue>({ query: "", setQuery: () => {} });

export function GlobalSearchProvider({ children }: { children: ReactNode }) {
  const [query, setQuery] = useState("");
  return <Ctx.Provider value={{ query, setQuery }}>{children}</Ctx.Provider>;
}

export const useGlobalSearch = () => useContext(Ctx);
