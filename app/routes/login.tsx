import { redirect, type LoaderFunctionArgs } from "react-router";

// The game no longer has its own sign-in. One identity now spans both sites —
// cftwit's users.id IS this database's users.id — so there is one place to
// authenticate, and it is the social site at the apex. Keeping a second login
// here meant two forms backed by the same accounts, and this one is the older,
// worse of the two: it cannot offer a sign-in link to the many members who
// arrived from 8hues or shade with a passkey, Google or a phone and have no
// password to type.
//
// next=game carries the reason they are here: somebody clicked Log in from the
// game, so once they are signed in cftwit mints a handoff and sends them
// straight back rather than leaving them on the timeline to find the way in.
//
// 302, not 301: this is a routing arrangement, and a permanent redirect would
// be cached in browsers long after it stopped being true.
//
// The other auth routes followed: /forgot-password redirects outright, while
// /reset-password and /auth/magic-link redirect only when they arrive without
// a ?token, so links already sitting in inboxes still redeem here.
export function loader({ request }: LoaderFunctionArgs) {
  const error = new URL(request.url).searchParams.get("error");
  const query = `?next=game${error ? `&error=${encodeURIComponent(error)}` : ""}`;
  return redirect(`https://hwmnbn.me/login${query}`, 302);
}

export default function LoginRedirect() {
  return null;
}
