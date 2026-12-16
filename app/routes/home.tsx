import { redirect } from "react-router";

// This worker's hostname, shade.hwmnbn.me, is the game's. The social side moved
// to cftwit at the hwmnbn.me apex, so the old social landing page that used to
// sit here (log in / create account) is a dead end: /login and /register
// already send people to the apex. The root goes straight into the game.
//
// 302, not 301, for the same reason as /login: this is a routing arrangement,
// and a permanent redirect would outlive it in browser caches.
export function loader() {
  return redirect("/shade", 302);
}

export default function Home() {
  return null;
}
