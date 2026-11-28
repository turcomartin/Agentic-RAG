/**
 * Conversations. The first two replay example transcripts from the design;
 * any message you send (in any chat) goes to the live agent.
 */
export type Chat = {
  id: string;
  title: string;
  /** Shorter title used in the mobile header. */
  shortTitle: string;
  workspace: string;
  initialContext: string[];
  /** Folder ids open in the navigator when this chat loads. */
  openFolders: string[];
};

export const CHATS: Chat[] = [
  {
    id: "churn-findings",
    title: "Churn findings from Q3 study",
    shortTitle: "Q3 churn drivers",
    workspace: "Research / Q3 Market Study",
    initialContext: ["Research/Q3 Market Study/q3-market-report.md", "Research/Q3 Market Study/survey-responses.csv"],
    openFolders: ["Research", "Research/Q3 Market Study"],
  },
  {
    id: "survey-q2-vs-q3",
    title: "Survey Q2 vs Q3",
    shortTitle: "Survey Q2 vs Q3",
    workspace: "Datasets",
    initialContext: ["Datasets/survey-q2.csv", "Datasets/survey-q3.csv"],
    openFolders: ["Datasets"],
  },
];

export const NEW_CHAT: Chat = {
  id: "new",
  title: "New chat",
  shortTitle: "New chat",
  workspace: "My files",
  initialContext: [],
  openFolders: [],
};

export function getChat(id: string): Chat | undefined {
  if (id === NEW_CHAT.id) return NEW_CHAT;
  return CHATS.find((c) => c.id === id);
}
