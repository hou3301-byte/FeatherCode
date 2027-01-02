import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {it,expect,vi} from "vitest";
import {MarkdownRenderer,MarkdownMediaProvider,ReplyImageScope} from "@/components/MarkdownRenderer";
import {RichFilePreview} from "@/components/RichFilePreview";
import {InstantHints} from "@/app/InstantHints";
import {InspectorSplit} from "@/features/diff/InspectorSplit";
import {MessageList} from "@/features/chat/MessageList";
import {FileContextMenu} from "@/components/FileContextMenu";
import {DiffPanel} from "@/features/diff/DiffPanel";
import {MobileBoardView} from "@/mobile/MobileBoardSheet";
import {formatMessageTime,resolveTurnTimestamps} from "@/i18n/zhCN";
import {createEmptyEnvRuntimeState,reduceAppEvent} from "@/stores/eventReducer";

const turns=[
  {id:"t0",status:"completed",items:[
    {type:"userMessage",id:"u",text:"[输入](/in.png)"},
    {type:"agentMessage",id:"progress",phase:"commentary",text:"[计划](/work.png)"},
    {type:"agentMessage",id:"a",text:"[第一张](sandbox:/first.png)\n\n`[代码](/code.png)`\n\n![阻止](https://example.org/tracker.png)"},
  ]},
  {id:"t1",status:"completed",items:[{type:"agentMessage",id:"b",text:"![第二张](/second.png) · [重复](/first.png)"}]},
];
const data=(key:string)=>"data:image/png;base64,"+btoa(key);
it("跨轮切换仅加载所选的回复图片，跳过重复、输入、代码和未许可的外链",async()=>{
  const resolveLocalImage=vi.fn(async (key:string)=>data(key));
  render(<MarkdownMediaProvider value={{resolveLocalImage}}>
    <ReplyImageScope turns={turns}><MarkdownRenderer content="![第二张](/second.png)"/></ReplyImageScope>
  </MarkdownMediaProvider>);
  fireEvent.click(await screen.findByAltText("第二张"));
  expect(screen.getByText("2 / 2")).toBeTruthy();
  expect(resolveLocalImage).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(window,{key:"+"});
  expect(screen.getByText("125%")).toBeTruthy();
  fireEvent.keyDown(window,{key:"ArrowLeft"});
  const dialog=within(screen.getByRole("dialog"));
  expect((await dialog.findByAltText("第一张")).getAttribute("src")).toBe(data("/first.png"));
  expect(dialog.getByText("100%")).toBeTruthy();
  fireEvent.click(dialog.getByRole("button",{name:"下一张"}));
  expect(dialog.getByText("2 / 2")).toBeTruthy();
  fireEvent.keyDown(window,{key:"Escape"});
  expect(screen.queryByRole("dialog")).toBeNull();
});
it("从文件侧栏打开当前会话的产物可切换，其他文件保持独立",async()=>{
  const file=(path:string)=><RichFilePreview replyTurns={turns} file={{path,fileKind:"image",dataBase64:"YWJj",sizeBytes:3,content:"",truncated:false}} onOpenFile={vi.fn()}/>;
  const view=render(file("/second.png"));
  fireEvent.click(screen.getByTitle("点击放大查看图片"));
  expect(screen.getByText("2 / 2")).toBeTruthy();
  view.rerender(file("/unrelated.png"));
  fireEvent.click(screen.getByTitle("点击放大查看图片"));
  expect(screen.queryByRole("button",{name:"下一张"})).toBeNull();
});
it("移入立即显示说明，移出时恢复原始标题",async()=>{
  const view=render(<><InstantHints/><button title="铺满窗口 (⌥⌘F)"><span>工具</span></button></>);
  const target=screen.getByText("工具");
  fireEvent.pointerOver(target);
  expect(screen.getByRole("tooltip").textContent).toBe("铺满窗口 (⌥⌘F)");
  expect(target.parentElement?.title).toBe("");
  fireEvent.pointerOut(target);
  expect(screen.queryByRole("tooltip")).toBeNull();
  expect(target.parentElement?.title).toBe("铺满窗口 (⌥⌘F)");
  fireEvent.pointerOver(target);
  view.rerender(<InstantHints/>);
  await waitFor(()=>expect(screen.queryByRole("tooltip")).toBeNull());
});
it("折叠文件列表不会重建预览内容",()=>{
  render(<InspectorSplit title="文件树" list={<button>文档</button>}><input aria-label="预览"/></InspectorSplit>);
  const preview=screen.getByRole("textbox");
  fireEvent.click(screen.getByTitle("收起文件树"));
  expect(screen.queryByRole("button",{name:"文档"})).toBeNull();
  fireEvent.click(screen.getByTitle("展开文件树"));
  expect(screen.getByRole("button",{name:"文档"})).toBeTruthy();
  expect(screen.getByRole("textbox")).toBe(preview);
});

it("分级格式化消息时间：当天仅时分、同年跨日带月日、跨年带年份，悬停展示完整日期时间",()=>{
  const now = new Date(2027, 0, 15, 23, 50, 0).getTime();
  const today = new Date(2027, 0, 15, 9, 5, 12).getTime();
  const sameYear = new Date(2027, 0, 2, 14, 30, 8).getTime();
  const prevYear = new Date(2026, 11, 31, 22, 10, 5).getTime();

  expect(formatMessageTime(today, now)).toMatchObject({ short: "09:05", full: "2027-01-15 09:05:12" });
  expect(formatMessageTime(Math.floor(sameYear / 1000), now)).toMatchObject({ short: "01-02 14:30", full: "2027-01-02 14:30:08" });
  expect(formatMessageTime(prevYear, now)).toMatchObject({ short: "2026-12-31 22:10", full: "2026-12-31 22:10:05" });

  // 支持从 Codex UUIDv7 Turn ID 回退解析起始时间，并由 durationMs 推导完成时间
  const resolved = resolveTurnTimestamps({
    id: "01a2d1a1-31e5-7740-b8cf-a70d84ae747c",
    startedAt: null,
    completedAt: null,
    durationMs: 5000,
  });
  expect(resolved.startedAtMs).toBeGreaterThan(Date.UTC(2026, 0, 1));
  expect(resolved.completedAtMs).toBe((resolved.startedAtMs ?? 0) + 5000);
});

it("提问与回答下方均展示具体时间并附带完整时间悬停提示，且实时事件自动补齐时间戳",()=>{
  let state = createEmptyEnvRuntimeState("env-1");
  state = reduceAppEvent(state, {
    kind: "notification",
    envId: "env-1",
    method: "turn/started",
    params: { threadId: "thr-1", turn: { id: "turn-1", items: [], status: "inProgress" } },
  });
  state = reduceAppEvent(state, {
    kind: "notification",
    envId: "env-1",
    method: "item/completed",
    params: {
      threadId: "thr-1",
      turnId: "turn-1",
      item: { id: "u-1", type: "userMessage", content: [{ type: "text", text: "你好" }] },
    },
  });
  state = reduceAppEvent(state, {
    kind: "notification",
    envId: "env-1",
    method: "item/completed",
    params: {
      threadId: "thr-1",
      turnId: "turn-1",
      item: { id: "a-1", type: "agentMessage", phase: "final_answer", text: "收到，已处理" },
    },
  });
  state = reduceAppEvent(state, {
    kind: "notification",
    envId: "env-1",
    method: "turn/completed",
    params: { threadId: "thr-1", turn: { id: "turn-1", status: "completed", durationMs: 1200 } },
  });

  const savedTurn = state.turnsByThread["thr-1"]?.[0];
  expect(savedTurn?.startedAt).toBeTypeOf("number");
  expect(savedTurn?.completedAt).toBeTypeOf("number");

  const startSec = Math.floor(new Date(2026, 5, 10, 10, 20, 30).getTime() / 1000);
  const endSec = Math.floor(new Date(2026, 5, 10, 10, 21, 45).getTime() / 1000);
  render(
    <MessageList
      profile={null}
      connectionState="connected"
      connectionDetail={null}
      lastExitEvent={null}
      threadId="thr-1"
      turns={[
        {
          id: "turn-hist",
          status: "completed",
          startedAt: startSec,
          completedAt: endSec,
          durationMs: 75_000,
          items: [
            { id: "u-h", type: "userMessage", content: [{ type: "text", text: "查一下日志" }] },
            { id: "a-h", type: "agentMessage", phase: "final_answer", text: "日志已检查完毕" },
          ],
        },
      ]}
      activePlan={null}
      compactedAt={null}
      cwd="/tmp"
      contentWidth="comfortable"
      onReconnect={vi.fn()}
      onOpenSettings={vi.fn()}
      onOpenDiff={vi.fn()}
      onOpenFile={vi.fn()}
    />
  );

  expect(screen.getByTitle("2026-06-10 10:20:30").tagName).toBe("TIME");
  expect(screen.getByTitle("2026-06-10 10:21:45").tagName).toBe("TIME");
});

it("回复中的外部链接可正常触发打开回调，且 Tauri 权限配置放行常见网页与邮件协议",()=>{
  const openExternalUrl = vi.fn();
  render(
    <MarkdownMediaProvider value={{ openExternalUrl }}>
      <MarkdownRenderer content="查看 [帮助文档](https://example.com/docs/chat) 或 [联系](mailto:test@example.com)" />
    </MarkdownMediaProvider>
  );
  fireEvent.click(screen.getByRole("link", { name: "帮助文档" }));
  expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/docs/chat");
  fireEvent.click(screen.getByRole("link", { name: "联系" }));
  expect(openExternalUrl).toHaveBeenCalledWith("mailto:test@example.com");

  const cap = JSON.parse(readFileSync(resolve(process.cwd(), "src-tauri/capabilities/default.json"), "utf8"));
  const openerPerm = cap.permissions.find(
    (p: unknown) => typeof p === "object" && p !== null && (p as { identifier?: string }).identifier === "opener:allow-open-url"
  ) as { allow?: Array<{ url?: string }> } | undefined;
  const allowedUrls = (openerPerm?.allow ?? []).map((entry) => entry.url);
  expect(allowedUrls).toEqual(expect.arrayContaining(["https://*", "http://*", "mailto:*"]));
});

it("右键菜单支持复制绝对路径、相对路径及本地访达定位，并在远程禁用访达项",()=>{
  const onCopyPath = vi.fn();
  const onRevealInFinder = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <FileContextMenu
      menu={{ x: 100, y: 120, path: "/Users/momo/proj/src/App.tsx", relativePath: "src/App.tsx" }}
      canRevealInFinder
      onClose={onClose}
      onCopyPath={onCopyPath}
      onRevealInFinder={onRevealInFinder}
    />
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "复制路径" }));
  expect(onCopyPath).toHaveBeenCalledWith("/Users/momo/proj/src/App.tsx", "已复制路径");
  fireEvent.click(screen.getByRole("menuitem", { name: "复制相对路径" }));
  expect(onCopyPath).toHaveBeenCalledWith("src/App.tsx", "已复制相对路径");
  fireEvent.click(screen.getByRole("menuitem", { name: "在访达中打开" }));
  expect(onRevealInFinder).toHaveBeenCalledWith("/Users/momo/proj/src/App.tsx");

  view.rerender(
    <FileContextMenu
      menu={{ x: 100, y: 120, path: "/home/dev/proj/src/App.tsx", relativePath: "src/App.tsx" }}
      canRevealInFinder={false}
      onClose={onClose}
      onCopyPath={onCopyPath}
      onRevealInFinder={onRevealInFinder}
    />
  );
  expect((screen.getByRole("menuitem", { name: "在访达中打开" }) as HTMLButtonElement).disabled).toBe(true);
});

it("变更列表右键文件触发上下文菜单回调",()=>{
  const onFileContextMenu = vi.fn();
  render(
    <DiffPanel
      turnDiffText={"diff --git a/src/demo.ts b/src/demo.ts\n--- a/src/demo.ts\n+++ b/src/demo.ts\n@@ -1 +1 @@\n-old\n+new\n"}
      sessionModifiedPaths={["src/demo.ts"]}
      workspaceGitDiffText=""
      cwd="/Users/momo/proj"
      onRefreshGit={vi.fn()}
      onOpenOriginalFile={vi.fn()}
      onFileContextMenu={onFileContextMenu}
    />
  );
  fireEvent.contextMenu(screen.getByRole("button", { name: /src\/demo\.ts/ }));
  expect(onFileContextMenu).toHaveBeenCalledTimes(1);
  expect(onFileContextMenu.mock.calls[0]?.[1]).toBe("src/demo.ts");
});

it("移动端项目看板支持按列切换与快速新增卡片",async()=>{
  const onSaveFlows = vi.fn(async () => {});
  render(
    <MobileBoardView
      profiles={[{ id: "env-1", name: "本机", kind: "local", agentKind: "codex", sshHost: null, sshUser: null, sshPort: null, codexPath: null, defaultCwd: "/Users/momo/proj", useDaemonProxy: false, createdAt: 1, updatedAt: 1 }]}
      snapshots={{ "env-1": { envId: "env-1", state: "connected", resolvedCodexPath: null, capabilities: { codexVersion: null, userAgent: null, codexHome: null, platformFamily: null, platformOs: null, supportsRateLimits: true, supportsModels: true, supportsThreads: true, supportsThreadFork: true, supportsMcp: true, supportsSkills: true, supportsFs: true, supportsCommandExec: true, supportsFuzzySearch: true, supportsDaemonProxy: false }, account: null, rateLimits: null, models: [], config: null, lastError: null } }}
      projectsByEnv={{ "env-1": [{ id: "p1", envId: "env-1", path: "/Users/momo/proj", name: "proj", pinned: false, lastOpenedAt: 1 }] }}
      activeEnvId="env-1"
      activeCwd="/Users/momo/proj"
      boards={[]}
      flows={[]}
      loading={false}
      onSaveFlows={onSaveFlows}
      onLaunchCard={vi.fn(async () => {})}
      onOpenThread={vi.fn()}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "新卡片" }));
  fireEvent.change(screen.getByPlaceholderText("任务标题（如：修复登录超时）"), { target: { value: "对齐 iOS 看板" } });
  fireEvent.click(screen.getByRole("button", { name: "添加" }));
  await waitFor(() => expect(onSaveFlows).toHaveBeenCalledTimes(1));
  const savedFlows = (onSaveFlows.mock.calls[0] as unknown as [unknown[], Array<{ title: string }>])[1];
  expect(savedFlows[0]?.title).toBe("对齐 iOS 看板");
});

it("正文行内文档链接保持紧凑行内样式，仅独立成段时渲染附件卡片",()=>{
  const { container } = render(
    <MarkdownRenderer
      onFileClick={vi.fn()}
      content={
        "记录已同步至 [PROGRESS.md](file:///repo/docs/PROGRESS.md) 与 [DECISIONS.md](file:///repo/docs/DECISIONS.md)。\n\n[ACCEPTANCE.md](file:///repo/docs/ACCEPTANCE.md)"
      }
    />
  );
  const inlineLinks = container.querySelectorAll("p .fc-source-link");
  expect(inlineLinks.length).toBe(2);
  const standaloneCards = container.querySelectorAll(".fc-file-gallery .fc-reply-file");
  expect(standaloneCards.length).toBe(1);
  expect(container.querySelectorAll("p .fc-reply-file").length).toBe(0);
});
