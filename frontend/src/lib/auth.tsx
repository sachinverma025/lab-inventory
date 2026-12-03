import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, setUnauthorizedHandler } from "./api";
import { ROLE_RANK, type AuthStatus, type Role, type User } from "./types";

/**
 * Who is logged in. The server is the only source of truth: we ask /auth/status
 * once on load, and again whenever any request comes back 401 (session expired,
 * disabled by an admin, logged out in another tab).
 *
 * The role checks here only hide buttons people can't use. The real
 * enforcement is on the server; hiding is just good manners.
 */
interface AuthValue {
  status: AuthStatus | undefined;
  user: User | null;
  loading: boolean;
  can: (role: Role) => boolean;
  refresh: () => Promise<unknown>;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["auth-status"], queryFn: () => api.get<AuthStatus>("/auth/status"), staleTime: 60_000 });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // Drop every cached page of data: the next user must not see the previous one's.
      qc.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth-status" });
      qc.invalidateQueries({ queryKey: ["auth-status"] });
    });
  }, [qc]);

  const user = q.data?.user ?? null;
  const value: AuthValue = {
    status: q.data,
    user,
    loading: q.isLoading,
    can: (role) => !!user && ROLE_RANK[user.role] >= ROLE_RANK[role],
    refresh: () => qc.invalidateQueries({ queryKey: ["auth-status"] }),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth outside AuthProvider");
  return v;
}
