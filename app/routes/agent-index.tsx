import { redirect } from "react-router";
import { CHATS } from "~/data/chats";
import { listChats } from "~/.server/chats";

/** /agent opens the most recent saved conversation, or the first example. */
export async function loader() {
  const [latest] = await listChats();
  return redirect(`/agent/${latest?.id ?? CHATS[0].id}`);
}
