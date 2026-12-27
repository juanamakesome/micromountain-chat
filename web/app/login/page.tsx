"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { useTheme } from "@/components/ThemeProvider";
import { api, ApiError } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const { resetToAlpine } = useTheme();
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    resetToAlpine();
    api
      .authStatus()
      .then((status) => {
        if (status.user || status.auth_mode === "none") {
          router.replace("/");
          return;
        }
        setNeedsSetup(status.needs_setup);
      })
      .catch(() => setError("Could not reach the API server."))
      .finally(() => setLoading(false));
  }, [router, resetToAlpine]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsSetup && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      if (needsSetup) {
        await api.setupAdmin({
          username: username.trim(),
          display_name: displayName.trim() || username.trim(),
          password,
        });
      } else {
        await api.login({ username: username.trim(), password });
      }
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center font-mono text-xs uppercase tracking-widest text-muted">
        Booting console...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="mm-panel w-full max-w-sm overflow-hidden rounded-2xl">
        <div className="mm-marquee border-x-0 border-t-0 px-5 py-4">
          <BrandMark subtitle={needsSetup ? "FIRST-RUN SETUP" : "OPERATOR LOGIN"} />
        </div>

        <div className="p-6">
          <p className="mb-5 font-mono text-xs text-muted">
            {needsSetup
              ? "Create the initial admin account to unlock your console."
              : "Authenticate to access your conversations and models."}
          </p>

          {error && (
            <div className="mb-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 font-mono text-xs text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div>
              <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                Username
              </label>
              <input
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="mm-lcd w-full rounded-lg px-3 py-2.5 font-mono text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
              />
            </div>

            {needsSetup && (
              <div>
                <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                  Display Name (optional)
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Admin"
                  className="mm-lcd w-full rounded-lg px-3 py-2.5 text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                Password
              </label>
              <input
                type="password"
                required
                minLength={needsSetup ? 8 : 1}
                autoComplete={needsSetup ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsSetup ? "At least 8 characters" : "••••••••"}
                className="mm-lcd w-full rounded-lg px-3 py-2.5 font-mono text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
              />
            </div>

            {needsSetup && (
              <div>
                <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                  Confirm Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat password"
                  className="mm-lcd w-full rounded-lg px-3 py-2.5 font-mono text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="mt-2 w-full rounded-lg bg-alpine py-2.5 font-mono text-xs font-bold uppercase tracking-[0.14em] text-room shadow-[0_0_20px_rgba(108,232,43,0.2)] transition hover:brightness-110 disabled:opacity-50"
            >
              {submitting ? "Working..." : needsSetup ? "Create Admin Account" : "Sign In"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
