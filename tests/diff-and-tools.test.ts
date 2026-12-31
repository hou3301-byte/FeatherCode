import { describe, expect, it } from "vitest";
import {
  buildSideBySideRows,
  classifyChangesByOrigin,
  formatDisplayDiffPath,
  isPathScopedToSession,
  parseUnifiedDiff,
} from "@/features/diff/diffParser";
import { summarizeTurnsFileChanges } from "@/features/diff/fileChangesSummary";
import { buildTurnTimelineSegments } from "@/features/tools/toolAggregator";
import type { ThreadItem, TurnRecord } from "@/types/codex";

describe("Diff 解析与变更归属保护测试", () => {
  const sampleDiff = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,4 @@
 const x = 1;
-const y = 2;
+const y = 20;
+const z = 30;
 export { x, y };
diff --git a/src/user-wip.ts b/src/user-wip.ts
new file mode 100644
--- /dev/null
+++ b/src/user-wip.ts
@@ -0,0 +1,2 @@
+// 用户原有未提交代码
+export const wip = true;
`;

  it("应正确解析文件状态、增删行数及 Side-by-Side 对齐行", () => {
    const files = parseUnifiedDiff(sampleDiff, "workspaceOriginal");
    expect(files).toHaveLength(2);
    expect(files[0].path).toBe("src/a.ts");
    expect(files[0].additions).toBe(2);
    expect(files[0].deletions).toBe(1);
    expect(files[1].status).toBe("added");

    const rows = buildSideBySideRows(files[0].lines);
    expect(rows.some((r) => r.left?.type === "del" && r.right?.type === "add")).toBe(true);
  });

  it("应严格区分 Agent 本轮修改、本会话修改与工作区原有修改", () => {
    const turnFiles = parseUnifiedDiff(
      `diff --git a/src/turn-edit.ts b/src/turn-edit.ts
--- a/src/turn-edit.ts
+++ b/src/turn-edit.ts
@@ -1 +1 @@
-a
+b
`,
      "agentTurn"
    );
    const workspaceFiles = parseUnifiedDiff(
      `diff --git a/src/turn-edit.ts b/src/turn-edit.ts
--- a/src/turn-edit.ts
+++ b/src/turn-edit.ts
@@ -1 +1 @@
-a
+b
diff --git a/src/earlier-session.ts b/src/earlier-session.ts
--- a/src/earlier-session.ts
+++ b/src/earlier-session.ts
@@ -1 +1 @@
-old
+new
diff --git a/src/user-original.ts b/src/user-original.ts
--- a/src/user-original.ts
+++ b/src/user-original.ts
@@ -1 +1 @@
-u1
+u2
`,
      "workspaceOriginal"
    );

    const classified = classifyChangesByOrigin({
      turnDiffFiles: turnFiles,
      sessionFilePaths: new Set(["src/turn-edit.ts", "src/earlier-session.ts"]),
      workspaceGitDiffFiles: workspaceFiles,
    });

    expect(classified.agentTurnFiles.map((f) => f.path)).toEqual(["src/turn-edit.ts"]);
    expect(classified.agentSessionFiles.map((f) => f.path)).toEqual(["src/earlier-session.ts"]);
    expect(classified.workspaceOriginalFiles.map((f) => f.path)).toEqual(["src/user-original.ts"]);
  });

  it("开启忽略空白选项后不应将纯缩进变动计入增删", () => {
    const wsDiff = `diff --git a/src/indent.ts b/src/indent.ts
--- a/src/indent.ts
+++ b/src/indent.ts
@@ -1,1 +1,1 @@
-  const a = 1;
+    const a = 1;
`;
    const normal = parseUnifiedDiff(wsDiff, "agentTurn", false);
    const ignored = parseUnifiedDiff(wsDiff, "agentTurn", true);
    expect(normal[0].additions).toBe(1);
    expect(ignored[0].additions).toBe(0);
    expect(ignored[0].deletions).toBe(0);
  });

  it("应严格隔离跨项目串入路径，保留当前项目与本会话 brain 产物，并合并同文件多次编辑", () => {
    const cwd = "/home/momo/dev/fproject-api";
    const threadId = "855a9ebc-4d59-4b38-ba51-e30a10ec7a18";

    expect(
      isPathScopedToSession("Users/momo/xs/春水/books/交接.json", cwd, threadId)
    ).toBe(false);
    expect(
      isPathScopedToSession("home/momo/dev/fproject-api/app/models/im/message.php", cwd, threadId)
    ).toBe(true);
    expect(
      isPathScopedToSession(
        `home/momo/.gemini/antigravity-cli/brain/${threadId}/design.md`,
        cwd,
        threadId
      )
    ).toBe(true);
    expect(
      formatDisplayDiffPath("home/momo/dev/fproject-api/app/models/im/message.php", cwd)
    ).toBe("app/models/im/message.php");

    const pollutedTurn: TurnRecord = {
      id: "turn-8",
      status: "completed",
      turnDiff: `diff --git a/Users/momo/xs/春水/books/交接.json b/Users/momo/xs/春水/books/交接.json
new file mode 100644
--- /dev/null
+++ b/Users/momo/xs/春水/books/交接.json
@@ -0,0 +1,2 @@
+{"a":1}
+{"b":2}
diff --git a/home/momo/dev/fproject-api/app/models/im/message.php b/home/momo/dev/fproject-api/app/models/im/message.php
--- a/home/momo/dev/fproject-api/app/models/im/message.php
+++ b/home/momo/dev/fproject-api/app/models/im/message.php
@@ -1 +1 @@
-old1
+new1
diff --git a/home/momo/dev/fproject-api/app/models/im/message.php b/home/momo/dev/fproject-api/app/models/im/message.php
--- a/home/momo/dev/fproject-api/app/models/im/message.php
+++ b/home/momo/dev/fproject-api/app/models/im/message.php
@@ -10 +10,2 @@
-old2
+new2
+new3
`,
      items: [],
    };

    const summary = summarizeTurnsFileChanges([pollutedTurn], cwd, threadId);
    expect(summary).not.toBeNull();
    expect(summary!.files).toHaveLength(1);
    expect(summary!.files[0].displayPath).toBe("app/models/im/message.php");
    expect(summary!.files[0].added).toBe(3);
    expect(summary!.files[0].removed).toBe(2);

    // 本轮无改文件、历史轮次有改文件时，归类到 agentSession 而非 agentTurn
    const classified = classifyChangesByOrigin({
      turnDiffFiles: [],
      sessionDiffFiles: parseUnifiedDiff(pollutedTurn.turnDiff!, "agentSession"),
      sessionFilePaths: new Set(),
      workspaceGitDiffFiles: [],
      cwd,
      threadId,
    });
    expect(classified.agentTurnFiles).toHaveLength(0);
    expect(classified.agentSessionFiles).toHaveLength(1);
    expect(classified.agentSessionFiles[0].path).toBe(
      "home/momo/dev/fproject-api/app/models/im/message.php"
    );
  });
});

describe("同类工具调用聚合展示测试", () => {
  it("应将连续多次读取/命令/修改聚合为清晰分组摘要，并与最终回答分离", () => {
    const items: ThreadItem[] = [
      { id: "u1", type: "userMessage", content: [{ type: "text", text: "帮我修复 bug" }] },
      {
        id: "r1",
        type: "commandExecution",
        command: "cat a.ts",
        commandActions: [{ type: "read", command: "cat a.ts", name: "a.ts", path: "src/a.ts" }],
      },
      {
        id: "r2",
        type: "commandExecution",
        command: "cat b.ts",
        commandActions: [{ type: "read", command: "cat b.ts", name: "b.ts", path: "src/b.ts" }],
      },
      {
        id: "c1",
        type: "commandExecution",
        command: "pnpm test",
        commandActions: [{ type: "unknown", command: "pnpm test" }],
      },
      {
        id: "f1",
        type: "fileChange",
        changes: [
          { path: "src/a.ts", kind: { type: "update" }, diff: "" },
          { path: "src/b.ts", kind: { type: "update" }, diff: "" },
        ],
      },
      { id: "m1", type: "agentMessage", text: "已修复并验证通过。" },
    ];

    const segs = buildTurnTimelineSegments("turn-1", items);
    expect(segs).toHaveLength(3);
    expect(segs[0].kind).toBe("userMessage");
    expect(segs[1].kind).toBe("activityRun");
    expect(segs[2].kind).toBe("agentMessage");

    if (segs[1].kind === "activityRun") {
      expect(segs[1].groups.map((g) => g.summaryText)).toEqual([
        "已读取 2 个文件",
        "已执行 1 条命令",
        "已修改 2 个文件",
      ]);
    }
  });
});
