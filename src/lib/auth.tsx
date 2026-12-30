/**
 * Authentication state backed by the real API (HttpOnly session cookie).
 * The principal is loaded once on boot from GET /auth/me and refreshed after every auth action.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { OtpRequestResultDto, PrincipalDto } from "@raderah/shared";
import { ApiError, api } from "./api";

export type AuthStatus = "loading" | "anonymous" | "authenticated";

interface MeResponse {
  user: PrincipalDto;
  needsProfile: boolean;
}

export interface OtpVerifyResult {
  user: PrincipalDto;
  needsProfile: boolean;
}

interface AuthCtx {
  user: PrincipalDto | null;
  status: AuthStatus;
  /** true while the name is still the placeholder given at first sign-in */
  needsProfile: boolean;
  /** latest error from the boot-time /me call (network/server) so the UI can offer a retry */
  loadError: string | null;
  refresh: () => Promise<PrincipalDto | null>;
  requestOtp: (phone: string) => Promise<OtpRequestResultDto>;
  verifyOtp: (phone: string, code: string) => Promise<OtpVerifyResult>;
  completeProfile: (fullName: string) => Promise<PrincipalDto>;
  updateProfile: (patch: { fullName?: string; email?: string }) => Promise<PrincipalDto>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PrincipalDto | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [needsProfile, setNeedsProfile] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<PrincipalDto | null> => {
    try {
      const me = await api<MeResponse>("auth/me");
      setUser(me.user);
      setNeedsProfile(me.needsProfile);
      setStatus("authenticated");
      setLoadError(null);
      return me.user;
    } catch (e) {
      setUser(null);
      setNeedsProfile(false);
      const err = e as ApiError;
      // 401/403 = simply not signed in (or suspended); anything else is an availability problem
      setStatus("anonymous");
      setLoadError(err.status === 401 || err.status === 403 ? null : err.message);
      return null;
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // a 401 from any API call means the server session is gone (idle expiry, revoke, suspension).
  // Re-check /auth/me once: when it also 401s, the stale user is dropped and the UI stops
  // impersonating a session that no longer exists. (auth/me's own 401 is ignored to avoid loops.)
  const refreshing = useRef(false);
  useEffect(() => {
    const onUnauthorized = (e: Event) => {
      const path = (e as CustomEvent<{ path?: string }>).detail?.path ?? "";
      if (path === "auth/me" || refreshing.current) return;
      refreshing.current = true;
      void refresh().finally(() => {
        refreshing.current = false;
      });
    };
    window.addEventListener("raderah:unauthorized", onUnauthorized);
    return () => window.removeEventListener("raderah:unauthorized", onUnauthorized);
  }, [refresh]);

  const value = useMemo<AuthCtx>(
    () => ({
      user,
      status,
      needsProfile,
      loadError,
      refresh,
      requestOtp: async (phone) => {
        const r = await api<OtpRequestResultDto>("auth/otp/request", { method: "POST", body: { phone } });
        return r;
      },
      verifyOtp: async (phone, code) => {
        const r = await api<OtpVerifyResult>("auth/otp/verify", { method: "POST", body: { phone, code } });
        setUser(r.user);
        setNeedsProfile(r.needsProfile);
        setStatus("authenticated");
        setLoadError(null);
        return r;
      },
      completeProfile: async (fullName) => {
        const r = await api<{ user: PrincipalDto; needsProfile: boolean }>("auth/profile/complete", { method: "POST", body: { fullName } });
        setUser(r.user);
        setNeedsProfile(r.needsProfile);
        return r.user;
      },
      updateProfile: async (patch) => {
        const r = await api<{ user: PrincipalDto }>("auth/profile", { method: "PATCH", body: patch });
        setUser(r.user);
        return r.user;
      },
      logout: async () => {
        try {
          await api("auth/logout", { method: "POST", body: {} });
        } catch (e) {
          const err = e as ApiError;
          // 401/403 = the server session is already gone → safe to clear the local state.
          // Anything else (offline, 5xx) REACHES the caller: on a shared device the server session
          // would survive and a refresh logs the previous user straight back in — the UI must
          // say "logout failed" instead of showing a success toast over a live session.
          if (err.status !== 401 && err.status !== 403) throw e;
        }
        setUser(null);
        setNeedsProfile(false);
        setStatus("anonymous");
      },
    }),
    [user, status, needsProfile, loadError, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthCtx {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

/** True for staff (any non-STUDENT role) — they reach the admin panel instead of the student area. */
export const isStaff = (u: PrincipalDto | null) => !!u && u.role !== "STUDENT";
