"use client";

import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/BrandMark";
import { useTheme } from "@/components/ThemeProvider";
import { api, ApiError } from "@/lib/api";

const PENDING_REQ_STORAGE_KEY = "mm_pending_access_request";

interface StoredPendingRequest {
  token: string;
  username: string;
  display_name: string;
}

type Mode = "login" | "request" | "waiting";

export default function LoginPage() {
  const router = useRouter();
  const { resetToAlpine } = useTheme();
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [mode, setMode] = useState<Mode>("login");

  // Login / setup / request shared fields
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Request-access extra fields
  const [who, setWho] = useState("");
  const [contact, setContact] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState(""); // hidden honeypot

  // Waiting / auto-claim state
  const [pendingReq, setPendingReq] = useState<StoredPendingRequest | null>(null);
  const [reqState, setReqState] = useState<"pending" | "approved" | "declined">("pending");

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const clearStoredPending = () => {
    try {
      window.localStorage.removeItem(PENDING_REQ_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    setPendingReq(null);
  };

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
        if (!status.needs_setup) {
          try {
            const raw = window.localStorage.getItem(PENDING_REQ_STORAGE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw) as StoredPendingRequest;
              if (parsed?.token) {
                setPendingReq(parsed);
                setMode("waiting");
              }
            }
          } catch {
            // ignore corrupted storage
          }
        }
      })
      .catch(() => setError("Could not reach the API server."))
      .finally(() => setLoading(false));
  }, [router, resetToAlpine]);

  // Poll approval status while waiting, and auto-claim as soon as admin approves
  useEffect(() => {
    if (mode !== "waiting" || !pendingReq) return;
    let cancelled = false;

    const checkStatus = async () => {
      try {
        const res = await api.accessRequestStatus(pendingReq.token);
        if (cancelled) return;
        if (res.status === "approved") {
          setReqState("approved");
          try {
            await api.claimAccessRequest(pendingReq.token);
            clearStoredPending();
            if (!cancelled) router.replace("/");
          } catch {
            clearStoredPending();
            if (!cancelled) {
              setMode("login");
              setUsername(pendingReq.username);
              setError("You're approved! Sign in with the username and password you chose.");
            }
          }
        } else if (res.status === "declined") {
          setReqState("declined");
          try {
            window.localStorage.removeItem(PENDING_REQ_STORAGE_KEY);
          } catch {
            // ignore
          }
        } else if (res.status === "unknown") {
          clearStoredPending();
          setMode("login");
        }
      } catch {
        // tolerate transient network hiccups while polling
      }
    };

    checkStatus();
    const timer = window.setInterval(checkStatus, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [mode, pendingReq, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if ((needsSetup || mode === "request") && password !== confirmPassword) {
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
        router.replace("/");
      } else if (mode === "request") {
        const submitted = await api.submitAccessRequest({
          username: username.trim(),
          display_name: displayName.trim() || username.trim(),
          password,
          who: who.trim(),
          contact: contact.trim(),
          note: note.trim(),
          website,
        });
        const stored: StoredPendingRequest = {
          token: submitted.claim_token,
          username: submitted.username,
          display_name: submitted.display_name,
        };
        try {
          window.localStorage.setItem(PENDING_REQ_STORAGE_KEY, JSON.stringify(stored));
        } catch {
          // ignore
        }
        setPendingReq(stored);
        setReqState("pending");
        setPassword("");
        setConfirmPassword("");
        setMode("waiting");
      } else {
        await api.login({ username: username.trim(), password });
        clearStoredPending();
        router.replace("/");
      }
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

  const subtitle = needsSetup
    ? "FIRST-RUN SETUP"
    : mode === "request"
      ? "ACCESS REQUEST"
      : mode === "waiting"
        ? "AWAITING APPROVAL"
        : "OPERATOR LOGIN";

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-8">
      <div className="mm-panel w-full max-w-sm overflow-hidden rounded-2xl">
        <div className="mm-marquee border-x-0 border-t-0 px-5 py-4">
          <BrandMark subtitle={subtitle} />
        </div>

        <div className="p-6">
          {!needsSetup && mode !== "waiting" && (
            <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-lg border border-cab-edge bg-lcd p-1">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`rounded-md py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider transition ${
                  mode === "login"
                    ? "bg-alpine text-room"
                    : "text-muted hover:text-ink"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("request");
                  setError(null);
                }}
                className={`rounded-md py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider transition ${
                  mode === "request"
                    ? "bg-alpine text-room"
                    : "text-muted hover:text-ink"
                }`}
              >
                Request Access
              </button>
            </div>
          )}

          {mode === "waiting" && pendingReq ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-cab-edge bg-lcd">
                {reqState === "approved" ? (
                  <CheckCircle2 className="h-6 w-6 text-alpine" />
                ) : reqState === "declined" ? (
                  <XCircle className="h-6 w-6 text-danger" />
                ) : (
                  <Clock className="h-6 w-6 animate-pulse text-alpine" />
                )}
              </div>

              {reqState === "approved" ? (
                <div className="space-y-1">
                  <p className="font-mono text-xs font-semibold uppercase tracking-wider text-alpine">
                    Approved — Signing you in...
                  </p>
                  <p className="text-xs text-muted">
                    Welcome, {pendingReq.display_name}!
                  </p>
                </div>
              ) : reqState === "declined" ? (
                <div className="space-y-1.5">
                  <p className="font-mono text-xs font-semibold uppercase tracking-wider text-red-300">
                    Request Not Approved
                  </p>
                  <p className="text-xs text-muted">
                    Your access request for <span className="font-mono text-ink">@{pendingReq.username}</span>{" "}
                    was declined by the administrator.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="font-mono text-xs font-semibold uppercase tracking-wider text-ink">
                    Request Sent for @{pendingReq.username}
                  </p>
                  <p className="text-xs leading-relaxed text-muted">
                    The admin has been pinged. Stay on this page to be signed in automatically the
                    moment you&apos;re approved — or close this tab and log in later with your
                    username and password.
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (reqState === "declined") clearStoredPending();
                    setUsername(pendingReq.username);
                    setMode("login");
                    setError(null);
                  }}
                  className="w-full rounded-lg border border-cab-edge bg-cab py-2 font-mono text-xs uppercase tracking-wider text-ink hover:border-alpine/60 hover:text-alpine"
                >
                  Back to Sign In
                </button>
                {reqState === "pending" && (
                  <button
                    type="button"
                    onClick={() => {
                      clearStoredPending();
                      setMode("request");
                    }}
                    className="font-mono text-[11px] text-muted underline hover:text-ink"
                  >
                    Start a different request
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <p className="mb-4 font-mono text-xs text-muted">
                {needsSetup
                  ? "Create the initial admin account to unlock your console."
                  : mode === "request"
                    ? "Pick your login details below — you'll get in as soon as the admin approves."
                    : "Authenticate to access your conversations and models."}
              </p>

              {error && (
                <div className="mb-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 font-mono text-xs text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3">
                {(needsSetup || mode === "request") && (
                  <div>
                    <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                      Display Name{needsSetup ? " (optional)" : ""}
                    </label>
                    <input
                      type="text"
                      required={mode === "request"}
                      autoFocus={mode === "request"}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder={needsSetup ? "Admin" : "Your name"}
                      className="mm-lcd w-full rounded-lg px-3 py-2 text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                    Username (login)
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus={mode === "login" || needsSetup}
                    autoComplete="username"
                    pattern={mode === "request" || needsSetup ? "^[a-zA-Z0-9._-]+$" : undefined}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={needsSetup ? "admin" : "username"}
                    className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={needsSetup || mode === "request" ? 8 : 1}
                    autoComplete={
                      needsSetup || mode === "request" ? "new-password" : "current-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      needsSetup || mode === "request" ? "At least 8 characters" : "••••••••"
                    }
                    className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                  />
                </div>

                {(needsSetup || mode === "request") && (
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
                      className="mm-lcd w-full rounded-lg px-3 py-2 font-mono text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                    />
                  </div>
                )}

                {mode === "request" && (
                  <>
                    <div>
                      <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                        Who are you?
                      </label>
                      <input
                        type="text"
                        required
                        value={who}
                        onChange={(e) => setWho(e.target.value)}
                        placeholder="e.g. Friend from work, family..."
                        className="mm-lcd w-full rounded-lg px-3 py-2 text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                        Email or Contact (optional)
                      </label>
                      <input
                        type="text"
                        value={contact}
                        onChange={(e) => setContact(e.target.value)}
                        placeholder="Email, Discord, phone..."
                        className="mm-lcd w-full rounded-lg px-3 py-2 text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block font-mono text-[11px] uppercase tracking-wider text-muted">
                        Notes (optional)
                      </label>
                      <textarea
                        rows={2}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="Anything you want to add..."
                        className="mm-lcd w-full rounded-lg px-3 py-2 text-sm text-ink placeholder-muted/50 focus:border-alpine/70 focus:outline-none"
                      />
                    </div>

                    {/* Hidden honeypot for automated bots */}
                    <input
                      type="text"
                      name="website"
                      tabIndex={-1}
                      autoComplete="off"
                      aria-hidden="true"
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                      className="pointer-events-none fixed -left-[9999px] h-0 w-0 opacity-0"
                    />
                  </>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="mt-2 w-full rounded-lg bg-alpine py-2.5 font-mono text-xs font-bold uppercase tracking-[0.14em] text-room shadow-[0_0_20px_rgba(108,232,43,0.2)] transition hover:brightness-110 disabled:opacity-50"
                >
                  {submitting
                    ? "Working..."
                    : needsSetup
                      ? "Create Admin Account"
                      : mode === "request"
                        ? "Send Access Request"
                        : "Sign In"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
