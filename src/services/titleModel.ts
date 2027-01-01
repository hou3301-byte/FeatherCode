import type { AgentKind, CodexModel } from "@/types/codex";

// AGY exposes effort as part of the model ID. Codex advertises a separate list.
export function titleModel(kind: AgentKind, models: CodexModel[]) {
  if (kind === "acp") return null;
  const model = kind === "codex" ? "gpt-5.6-luna" : "gemini-helium-low";
  const match = models.find((m) => !m.hidden && m.id === model);
  if (!match) return null;
  const effort =
    kind === "agy"
      ? "low"
      : ["none", "minimal", "low", "medium", "high", "xhigh", "max"].find((level) =>
          match.supportedReasoningEfforts?.some((o) => o.reasoningEffort === level),
        );
  return effort ? { model, effort } : null;
}
