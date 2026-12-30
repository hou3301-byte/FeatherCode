import { useState } from "react";
import { GitFork, Loader2 } from "lucide-react";

export function ForkChatButton({ onFork, mobile }: { onFork: () => Promise<void>; mobile?: boolean }) {
  const [pending, setPending] = useState(false);
  return (
    <button
      type="button"
      aria-label="分支到新聊天"
      title="分支到新聊天"
      disabled={pending}
      aria-busy={pending}
      onClick={async () => {
        setPending(true);
        try {
          await onFork();
        } finally {
          setPending(false);
        }
      }}
      className={`inline-flex items-center gap-1 rounded-md text-subtle transition-colors hover:bg-surface-hover hover:text-foreground active:bg-surface-hover ${mobile ? "min-h-9 px-1.5" : "p-1"}`}
    >
      {pending ? <Loader2 className="size-3.5 animate-spin" /> : <GitFork className="size-4" />}
      <span>{pending ? "创建中" : "分支"}</span>
    </button>
  );
}
