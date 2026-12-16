import { redirect, type LoaderFunctionArgs } from "react-router";

// The social side lives at the hwmnbn.me apex now (cftwit); this worker's host,
// shade.hwmnbn.me, is the game's. This old social profile sends people to the
// same person's profile on the new site. Ids are shared between the two
// databases but usernames can differ, so cftwit looks the username up by id.
// 302, not 301, like /login: a routing arrangement shouldn't stick in browser caches.
export function loader({ params }: LoaderFunctionArgs) {
  return redirect(`https://hwmnbn.me/api/go/user/${encodeURIComponent(params.id ?? "")}`, 302);
}

export default function SocialProfileRedirect() {
  return null;
}
