import { redirect, type LoaderFunctionArgs } from "react-router";

// The game has its own log-in again, inside /shade. This is the old address, kept for the
// links and bookmarks that use it, and for GET /api/auth/handoff, which sends people here
// with ?error=handoff. The page there also offers hwmnbn.me, which opens the same account
// and can email a sign-in link to people who have no password.
//
// 302, not 301: a routing arrangement, not a permanent fact about the URL.
export function loader({ request }: LoaderFunctionArgs) {
  const error = new URL(request.url).searchParams.get("error");
  return redirect(`/shade/login${error ? `?error=${encodeURIComponent(error)}` : ""}`, 302);
}

export default function LoginRedirect() {
  return null;
}
