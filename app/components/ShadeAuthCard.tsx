import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/AuthContext";

/** The frame both the game's sign-up and log-in pages sit in. */
export function ShadeAuthCard({ title, children }: { title: string; children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  // Covers both arriving here signed in already and having just finished the form.
  useEffect(() => { if (isAuthenticated) navigate("/shade/dashboard", { replace: true }); }, [isAuthenticated, navigate]);

  return (
    <div className="max-w-md mx-auto px-4 py-10 space-y-5">
      <h1 className="text-3xl font-bold neon-text text-center">{title}</h1>
      {children}
    </div>
  );
}

export function AuthField({ label, hint, error, ...input }: { label: string; hint?: string; error?: string | null } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (error) ref.current?.focus(); }, [error]);
  const note = error || hint;
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-shade-red-100 mb-1.5">{label}</label>
      <input
        {...input} id={id} ref={ref} aria-invalid={!!error} aria-describedby={note ? `${id}-note` : undefined}
        className={`w-full px-3 py-3 rounded-lg text-base bg-shade-black-950 border text-shade-red-100 placeholder:text-shade-ash-dim focus:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400 ${
          error ? "border-shade-red-500" : "border-shade-red-800/60"
        }`}
      />
      {note && <p id={`${id}-note`} role={error ? "alert" : undefined} className={`mt-1.5 text-sm ${error ? "text-shade-red-300" : "text-shade-ash"}`}>{note}</p>}
    </div>
  );
}

export function AuthSubmit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button
      type="submit" disabled={busy}
      className="w-full py-3.5 rounded-lg font-bold text-lg text-white bg-gradient-to-r from-shade-red-700 via-fuchsia-700 to-shade-red-600 hover:from-shade-red-600 hover:to-shade-red-500 transition-all shadow-lg shadow-fuchsia-900/40 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-fuchsia-400"
    >
      {busy ? "One moment…" : children}
    </button>
  );
}

/** The other way in: the same account, by way of the social site. */
export function SocialInstead({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="block w-full py-3 rounded-lg text-center font-semibold text-shade-red-100 bg-shade-black-800 border border-white/15 hover:border-white/40 transition-all focus-visible:outline-2 focus-visible:outline-fuchsia-400">
      {children}
    </a>
  );
}

type Problem = { message: string; field?: string };

/** Post a form, then load who that made us. Says which field was wrong when the server does. */
export function useAuthSubmit(path: string) {
  const { refreshUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  const submit = async (body: Record<string, string>) => {
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) await refreshUser();
      else {
        const data = await res.json().catch(() => null) as { error?: string; field?: string } | null;
        setProblem({ message: data?.error || "That didn't go through. Try again.", field: data?.field });
      }
    } catch {
      setProblem({ message: "Couldn't reach the server. Check your connection and try again." });
    }
    setBusy(false);
  };

  return { busy, problem, submit, errorFor: (field: string) => (problem?.field === field ? problem.message : null) };
}
