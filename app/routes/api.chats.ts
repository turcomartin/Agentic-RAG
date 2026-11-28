import { data } from "react-router";
import type { Route } from "./+types/api.chats";
import { deleteChat, isChatId, loadChat, parseChat, saveChat } from "~/.server/chats";

/** PUT saves a conversation; DELETE removes it. Body for PUT: SavedChat JSON. */
export async function action({ request, params }: Route.ActionArgs) {
  const id = params.chatId;
  if (!isChatId(id)) throw data("Invalid chat id", { status: 400 });
  if (request.method === "DELETE") {
    await deleteChat(id);
    return { ok: true };
  }
  if (request.method !== "PUT") throw data("Method not allowed", { status: 405 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw data("Expected a JSON body", { status: 400 });
  }
  try {
    const chat = parseChat(id, body);
    // Server-owned field: the browser never sets where a chat was imported from.
    chat.importedFrom = (await loadChat(id))?.importedFrom;
    await saveChat(chat);
  } catch (e) {
    throw data((e as Error).message, { status: 413 });
  }
  return { ok: true };
}
