import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, getToken, setToken } from "./api";

export type User = { id: string; email: string; displayName: string };

type AuthState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "authenticated"; user: User };

type AuthContextValue = AuthState & {
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  logout: () => void;
  refresh: () => Promise<void>;
  updateDisplayName: (displayName: string) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: "loading" });

  const refresh = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setState({ status: "anonymous" });
      return;
    }
    try {
      const user = await api<User>("/api/auth/me");
      setState({ status: "authenticated", user });
    } catch {
      setToken(null);
      setState({ status: "anonymous" });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ token: string; user: User }>("/api/auth/login", {
      method: "POST",
      json: { email, password },
    });
    setToken(r.token);
    setState({ status: "authenticated", user: r.user });
  }, []);

  const register = useCallback(
    async (email: string, password: string, displayName: string) => {
      const r = await api<{ token: string; user: User }>("/api/auth/register", {
        method: "POST",
        json: { email, password, displayName },
      });
      setToken(r.token);
      setState({ status: "authenticated", user: r.user });
    },
    []
  );

  const logout = useCallback(() => {
    setToken(null);
    setState({ status: "anonymous" });
  }, []);

  const updateDisplayName = useCallback(async (displayName: string) => {
    await api("/api/auth/me", { method: "PATCH", json: { displayName } });
    setState((s) =>
      s.status === "authenticated"
        ? { status: "authenticated", user: { ...s.user, displayName } }
        : s
    );
  }, []);

  const value = useMemo(
    () =>
      ({
        ...state,
        login,
        register,
        logout,
        refresh,
        updateDisplayName,
      }) satisfies AuthContextValue,
    [state, login, register, logout, refresh, updateDisplayName]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider missing");
  return ctx;
}
