import { redirect } from "react-router";

// The game has its own sign-up again, inside /shade. This is the old address, kept for
// the links and bookmarks that use it. The page there also offers signing up on
// hwmnbn.me, which makes the same account.
//
// 302, not 301: a routing arrangement, not a permanent fact about the URL.
export function loader() {
  return redirect("/shade/signup", 302);
}

export default function RegisterRedirect() {
  return null;
}
