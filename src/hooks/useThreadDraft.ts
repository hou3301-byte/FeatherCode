import { useCallback, useState, type SetStateAction } from "react";

// 分支和原对话各自保留未发送的草稿、附件或引用。只驻留在当前窗口内。
export function useThreadDraft<T extends string | unknown[]>(key: string, empty: T) {
  const [drafts, setDrafts] = useState<Record<string, T>>({});
  const [initial] = useState(empty);
  const update = useCallback((action: SetStateAction<T>) => {
    setDrafts((prev) => {
      const next = typeof action === "function" ? action(prev[key] ?? initial) : action;
      const drafts = { ...prev };
      if (next.length) drafts[key] = next;
      else delete drafts[key];
      return drafts;
    });
  }, [key, initial]);
  return [drafts[key] ?? initial, update, () => setDrafts({})] as const;
}
