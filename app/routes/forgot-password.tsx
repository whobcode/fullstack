import { redirect } from "react-router";

// Nothing is redeemed here — this route only ever showed a form that asked for
// an email address and posted it to /auth/password-reset/request. The accounts
// behind that form are now the same accounts cftwit holds, and cftwit's /forgot
// can reach members this form cannot: the ones who arrived from 8hues, Google
// or a phone and have no password to reset in the first place.
//
// So this one redirects unconditionally. There is no token to protect.
//
// 302, not 301: a routing arrangement, not a permanent fact about the URL.
export function loader() {
  return redirect("https://hwmnbn.me/forgot", 302);
}

export default function ForgotPasswordRedirect() {
  return null;
}
