import { redirect } from "react-router";

// The social side lives at the hwmnbn.me apex now (cftwit); this worker's host,
// shade.hwmnbn.me, is the game's. This old social page sends people to the new site's messages.
// 302, not 301, like /login: a routing arrangement shouldn't stick in browser caches.
export function loader() {
  return redirect("https://hwmnbn.me/messages", 302);
}

export default function MessagesRedirect() {
  return null;
}
