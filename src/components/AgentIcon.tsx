import { Sparkles, Plug } from "lucide-react";
import type { AgentKind } from "@/types/codex";

export function AgentIcon({ kind, className }: { kind: AgentKind; className: string }) {
  if (kind === "acp") return <Plug aria-hidden="true" className={className} />;
  if (kind === "agy") return <Sparkles aria-hidden="true" className={className} />;

  // Codex 的云形轮廓与终端提示符，按小尺寸单色图标绘制。
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M5.1 5.1a4 4 0 0 1 6.7-2 4 4 0 0 1 5.1 5.1 4 4 0 0 1-2 6.7 4 4 0 0 1-6.7 2 4 4 0 0 1-5.1-5.1 4 4 0 0 1 2-6.7Z" />
      <path d="m6.6 7.8 1.7 2.2-1.7 2.2m4.1 0h2.8" />
    </svg>
  );
}
