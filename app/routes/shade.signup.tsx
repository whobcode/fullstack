import { useState } from "react";
import { Link } from "react-router-dom";
import { AuthField, AuthSubmit, ShadeAuthCard, SocialInstead, useAuthSubmit } from "../components/ShadeAuthCard";

/** Join the game without going through the social site. See workers/src/core/signup.ts. */
export default function ShadeSignUpPage() {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busy, problem, submit, errorFor } = useAuthSubmit("register");

  return (
    <ShadeAuthCard title="Claim your shade">
      <form onSubmit={(e) => { e.preventDefault(); submit({ username, email, password }); }} className="space-y-4">
        <AuthField
          label="Name" name="username" value={username} onChange={(e) => setUsername(e.target.value)} error={errorFor("username")}
          hint="3 to 20 letters, numbers or underscores. Other players see this."
          autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]+"
          title="Letters, numbers and underscores only"
        />
        <AuthField
          label="Email" name="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errorFor("email")}
          hint="Never shown to other players. It's how you get back in if you forget your password." autoComplete="email" required maxLength={254}
        />
        <AuthField
          label="Password" name="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} error={errorFor("password")}
          hint="At least 8 characters." autoComplete="new-password" required minLength={8} maxLength={128}
        />
        {problem && !["username", "email", "password"].includes(problem.field ?? "") && <p role="alert" className="text-sm text-shade-red-300">{problem.message}</p>}
        <AuthSubmit busy={busy}>Start playing</AuthSubmit>
      </form>

      <p className="text-center text-shade-red-200">
        Already have a shade? <Link to="/shade/login" className="text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200">Log in</Link>
      </p>

      <div className="pt-5 border-t border-white/10 space-y-3">
        <SocialInstead href="https://hwmnbn.me/signup?next=game">Sign up on hwmnbn.me instead</SocialInstead>
        <p className="text-sm text-shade-ash text-center">
          It's one account either way, with the same email and password. If you sign up here, nobody sees you on hwmnbn.me unless you sign in there.
        </p>
      </div>
    </ShadeAuthCard>
  );
}
