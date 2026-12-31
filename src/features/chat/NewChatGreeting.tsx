import { Feather, Folder } from "lucide-react";

export function NewChatGreeting() {
  return (
    <div className="@container mb-5 flex items-center justify-center gap-2.5 sm:mb-6">
      <Feather className="size-7 text-accent @[360px]:size-8" strokeWidth={1.7} />
      <h2 className="font-editorial text-[24px] font-medium tracking-tight @[360px]:text-[29px]">
        今天想做点什么？
      </h2>
    </div>
  );
}

export function ProjectLabel({ cwd, showPath = false }: { cwd: string; showPath?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] text-muted" title={cwd}>
      <Folder className="size-4 shrink-0" />
      <span className="truncate">{showPath ? cwd : cwd.split("/").filter(Boolean).at(-1) || cwd}</span>
    </span>
  );
}
