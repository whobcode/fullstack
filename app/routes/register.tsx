import { redirect, type LoaderFunctionArgs } from "react-router";

// Signing up happens on the social site, for the same reason signing in does:
// one identity across both, created in one place. A cftwit signup writes this
// database's users row too, so a player created there arrives here complete,
// and the character is minted on their first visit to the game.
//
// Registering here instead would have made an account with no social side,
// which is the half this product is moving to.
//
// next=game sends them back into the game once they are done, rather than
// leaving them on a timeline they did not ask for yet.
export function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  return redirect(`https://hwmnbn.me/signup?next=game${url.hash}`, 302);
}

export default function RegisterRedirect() {
  return null;
}
