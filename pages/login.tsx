import { useState } from "react";
import { useRouter } from "next/router";
import Head from "next/head";

export default function Login() {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      if (res.ok) {
        router.replace("/");
      } else {
        const j = await res.json().catch(() => ({}));
        setError(j.error || "Incorrect PIN");
      }
    } catch {
      setError("Network error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Head>
        <title>Sign in · Watch Deals</title>
      </Head>
      <main className="flex min-h-screen items-center justify-center bg-background px-4">
        <form
          onSubmit={submit}
          className="w-full max-w-sm rounded-xl border border-border bg-card p-6"
        >
          <h1 className="text-[22px] font-semibold tracking-tight">Watch Deals</h1>
          <label htmlFor="pin" className="mb-2 mt-5 block text-[14px] text-muted">
            Enter your PIN
          </label>
          <input
            id="pin"
            type="password"
            inputMode="numeric"
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="••••"
            className="mb-3 w-full rounded-lg border border-border bg-background px-4 py-3 text-base tabular-nums text-foreground outline-none focus:border-brand"
          />
          {error && <p className="mb-3 text-sm text-danger">{error}</p>}
          <button
            type="submit"
            disabled={busy || !pin}
            className="w-full rounded-lg bg-brand px-4 py-3 font-medium text-on-brand transition-colors duration-150 hover:bg-brand-hover disabled:opacity-50"
          >
            {busy ? "Checking…" : "Unlock"}
          </button>
        </form>
      </main>
    </>
  );
}
