import { loadOlderMessages, useConnectionStore } from "@/lib/socket";

export function OlderMessagesButton({ conversationId }: { conversationId: string }) {
  const page = useConnectionStore((s) => s.history[conversationId]);
  const ready = useConnectionStore((s) => s.ready);
  if (page?.paused)
    return <p role="status">History recovery paused at the server rate limit. Resuming automatically.</p>;
  if (page?.loading) return <p role="status">Loading history…</p>;
  if (!page || (!page.failed && page.nextCursor === null)) return null;

  return (
    <button
      type="button"
      disabled={!ready}
      className="block mx-auto mb-3 text-sm underline disabled:opacity-50"
      onClick={() => void loadOlderMessages(conversationId)}
    >
      {page.failed ? "Retry loading history" : "Load older messages"}
    </button>
  );
}
