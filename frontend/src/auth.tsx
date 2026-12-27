import { createContext, useEffect, useContext, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./api";

export type CurrentUser = {
  id: number;
  name: string;
  role: string;
  permissions: string[];
  mustChangePassword: boolean;
};

type AuthValue = {
  user: CurrentUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  canPrice: boolean;
  can: (permission: string) => boolean;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const { data: user, isLoading } = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<CurrentUser>("/auth/me");
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    retry: false,
  });

  useEffect(() => {
    function expire() {
      void queryClient.cancelQueries();
      queryClient.setQueryData(["me"], null);
      queryClient.removeQueries({ predicate: q => q.queryKey[0] !== "me" });
    }
    window.addEventListener("session-expired",expire);
    return () => window.removeEventListener("session-expired",expire);
  },[queryClient]);

  async function login(email: string, password: string) {
    await api("/auth/login", { method: "POST", body: { email, password } });
    queryClient.removeQueries({ predicate: q => q.queryKey[0] !== "me" });
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  }

  async function logout() {
    queryClient.setQueryData(["me"], null);

    try {
      await api("/auth/logout", { method: "POST" });
    } catch {
      // The UI is already logged out, even if the server request fails.
    }

    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "me" });
  }

  const value: AuthValue = {
    user: user ?? null,
    loading: isLoading,
    login,
    logout,
    canPrice: user?.role === "Admin" && user.permissions.includes("catalogue.manage"),
    can: (permission) => user?.permissions.includes(permission) ?? false,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
