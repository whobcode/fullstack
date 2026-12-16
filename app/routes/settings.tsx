import { redirect } from "react-router";

// Account settings (password, deleting the account) live on the social site at
// the apex now. Deleting there removes the game account too.
export function loader() {
  return redirect("https://hwmnbn.me/settings", 302);
}

export default function SettingsRedirect() {
  return null;
}
