import { redirect } from "react-router";
import { CHATS } from "~/data/chats";

/** /agent opens the most recent conversation. */
export function loader() {
  return redirect(`/agent/${CHATS[0].id}`);
}
