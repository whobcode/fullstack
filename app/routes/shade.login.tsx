import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AuthField, AuthSubmit, ShadeAuthCard, SocialInstead, useAuthSubmit } from "../components/ShadeAuthCard";

/** Log in to the game, here or by way of the social site. Both open the same account. */
export default function ShadeLogInPage() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const { busy, problem, submit, errorFor } = useAuthSubmit("login");
  // Where a hand-off from hwmnbn.me lands when it doesn't work (GET /api/auth/handoff).
  const handoffFailed = useSearchParams()[0].get("error") === "handoff";
  const wrong = problem?.message === "Invalid credentials" ? "That name or email doesn't go with that password. If you joined on hwmnbn.me, use the button below." : problem?.message;

  return (
    <ShadeAuthCard title="Enter your shade">
      {handoffFailed && !problem && (
        <p role="status" className="p-3 rounded-lg border border-amber-600/50 bg-amber-950/30 text-sm text-amber-100">
          We couldn't bring you over from hwmnbn.me. Log in here, or try again from there.
        </p>
      )}
      <form onSubmit={(e) => { e.preventDefault(); submit({ email: identifier, password }); }} className="space-y-4">
        <AuthField
          label="Name or email" name="username" value={identifier} onChange={(e) => setIdentifier(e.target.value)} error={errorFor("email")}
          autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3}
        />
        <AuthField
          label="Password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} error={errorFor("password")}
          autoComplete="current-password" required
        />
        {problem && !["email", "password"].includes(problem.field ?? "") && <p role="alert" className="text-sm text-shade-red-300">{wrong}</p>}
        <AuthSubmit busy={busy}>Log in</AuthSubmit>
      </form>

      <div className="text-center text-shade-red-200 space-y-2">
        <p>New here? <Link to="/shade/signup" className="text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200">Claim your shade</Link></p>
        <p className="text-sm">
          <a href="https://hwmnbn.me/forgot" className="text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200">Forgot your password, or never had one?</a>
        </p>
      </div>

      <div className="pt-5 border-t border-white/10">
        <SocialInstead href="https://hwmnbn.me/login?next=game">Log in with hwmnbn.me</SocialInstead>
      </div>
    </ShadeAuthCard>
  );
}
