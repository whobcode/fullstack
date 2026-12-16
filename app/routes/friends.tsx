import { redirect } from "react-router";

// The social side lives at the hwmnbn.me apex now (cftwit); this worker's host,
// shade.hwmnbn.me, is the game's. This old social page sends people to Explore, where the new site suggests who to follow.
// 302, not 301, like /login: a routing arrangement shouldn't stick in browser caches.
export function loader() {
  return redirect("https://hwmnbn.me/explore", 302);
}

export default function FriendsRedirect() {
  return null;
}
