import { redirect } from "react-router";

// The social side lives at the hwmnbn.me apex now (cftwit); this worker's host,
// shade.hwmnbn.me, is the game's. This old social page sends people to your profile on the new site.
// cftwit picks the username, which can differ from shade's.
// 302, not 301, like /login: a routing arrangement shouldn't stick in browser caches.
export function loader() {
  return redirect("https://hwmnbn.me/api/go/me", 302);
}

export default function ProfileMeRedirect() {
  return null;
}
