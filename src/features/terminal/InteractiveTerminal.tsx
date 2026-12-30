import React, { useCallback, useEffect, useRef, useState } from "react";
import { Terminal as XTerm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { ExternalLink, Plus, RotateCw, Trash2, X } from "lucide-react";
import { codexService, isTauriRuntime } from "@/services/codexService";
import { terminalBus } from "@/services/terminalBus";

interface TerminalTab {
  id: string; // local tab id
  title: string;
  sessionId: string | null;
  exited: boolean;
  error: string | null;
}

interface InteractiveTerminalProps {
  envId: string | null;
  cwd: string | null;
}

const ITERM_DARK_THEME = {
  background: "#232323",
  foreground: "#f1f1f0",
  cursor: "#ee967d",
  cursorAccent: "#232323",
  selectionBackground: "rgba(224, 130, 98, 0.28)",
  black: "#292929",
  red: "#e97567",
  green: "#67c587",
  yellow: "#e5b567",
  blue: "#7aa2f7",
  magenta: "#c4a3f5",
  cyan: "#6ec6c1",
  white: "#dedede",
  brightBlack: "#858585",
  brightRed: "#f48f82",
  brightGreen: "#84d9a0",
  brightYellow: "#f0c980",
  brightBlue: "#9bb9fa",
  brightMagenta: "#d5bdf8",
  brightCyan: "#8ad9d5",
  brightWhite: "#fdfdfc",
};

const SingleTerminalPane: React.FC<{
  tab: TerminalTab;
  active: boolean;
  envId: string;
  cwd: string | null;
  onSessionBound: (tabId: string, sessionId: string) => void;
  onSessionExited: (tabId: string) => void;
  onSessionError: (tabId: string, err: string) => void;
}> = ({ tab, active, envId, cwd, onSessionBound, onSessionExited, onSessionError }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionIdRef = useRef<string | null>(tab.sessionId);

  useEffect(() => {
    sessionIdRef.current = tab.sessionId;
  }, [tab.sessionId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new XTerm({
      fontFamily: '"SF Mono", Menlo, Monaco, "MesloLGS NF", ui-monospace, monospace',
      fontSize: 12.5,
      lineHeight: 1.32,
      cursorBlink: true,
      cursorStyle: "bar",
      scrollback: 5000,
      macOptionIsMeta: true,
      allowProposedApi: false,
      theme: ITERM_DARK_THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;

    const safeFit = () => {
      try {
        fit.fit();
        if (sessionIdRef.current && isTauriRuntime()) {
          void codexService.ptyResize(sessionIdRef.current, term.cols, term.rows);
        }
      } catch {
        // 容器隐藏时忽略 fit 尺寸异常
      }
    };

    const dataDispose = term.onData((data) => {
      if (sessionIdRef.current && isTauriRuntime()) {
        void codexService.ptyWrite(sessionIdRef.current, data);
      }
    });

    const ro = new ResizeObserver(() => {
      requestAnimationFrame(safeFit);
    });
    ro.observe(el);

    let unsubBus: (() => void) | null = null;
    let cancelled = false;

    const bootPty = async () => {
      requestAnimationFrame(safeFit);
      if (!isTauriRuntime()) {
        term.writeln("\x1b[33m[预览模式]\x1b[0m 请在原生 FeatherCode 桌面应用中体验真实交互式 PTY 终端。");
        return;
      }
      try {
        const cols = Math.max(40, term.cols || 80);
        const rows = Math.max(12, term.rows || 24);
        const sid = await codexService.ptySpawn(envId, cwd, cols, rows);
        if (cancelled) {
          void codexService.ptyClose(sid);
          return;
        }
        sessionIdRef.current = sid;
        onSessionBound(tab.id, sid);
        unsubBus = terminalBus.subscribe(
          sid,
          (chunk) => term.write(chunk),
          () => {
            term.writeln("\r\n\x1b[90m[终端会话已退出]\x1b[0m");
            onSessionExited(tab.id);
          }
        );
        setTimeout(() => {
          safeFit();
          term.focus();
        }, 80);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        term.writeln(`\x1b[31m启动终端失败：${msg}\x1b[0m`);
        onSessionError(tab.id, msg);
      }
    };

    void bootPty();

    return () => {
      cancelled = true;
      ro.disconnect();
      dataDispose.dispose();
      unsubBus?.();
      if (sessionIdRef.current && isTauriRuntime()) {
        void codexService.ptyClose(sessionIdRef.current);
      }
      term.dispose();
    };
    // 仅在首次挂载或重启新 tab 时创建 PTY
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  // 切到该 tab 时重新 fit 并自动聚焦键盘输入
  useEffect(() => {
    if (!active || !fitRef.current || !termRef.current) return;
    const t = setTimeout(() => {
      try {
        fitRef.current?.fit();
        if (sessionIdRef.current && isTauriRuntime()) {
          void codexService.ptyResize(
            sessionIdRef.current,
            termRef.current!.cols,
            termRef.current!.rows
          );
        }
        termRef.current?.focus();
      } catch {
        // ignore
      }
    }, 30);
    return () => clearTimeout(t);
  }, [active]);

  return (
    <div
      className={`h-full w-full bg-[#232323] p-2 ${active ? "block" : "hidden"}`}
      onClick={() => termRef.current?.focus()}
    >
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
};

export const InteractiveTerminal: React.FC<InteractiveTerminalProps> = ({ envId, cwd }) => {
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const seqRef = useRef(1);

  const createTab = useCallback(() => {
    const num = seqRef.current++;
    const id = `term-${Date.now()}-${num}`;
    const newTab: TerminalTab = {
      id,
      title: `zsh #${num}`,
      sessionId: null,
      exited: false,
      error: null,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(id);
  }, []);

  // 切换环境时重置终端列表并自动开启一个新交互终端
  useEffect(() => {
    if (!envId) {
      setTabs([]);
      setActiveTabId(null);
      return;
    }
    const id = `term-${Date.now()}-${seqRef.current++}`;
    setTabs([
      {
        id,
        title: "终端 #1",
        sessionId: null,
        exited: false,
        error: null,
      },
    ]);
    setActiveTabId(id);
  }, [envId]);

  const closeTab = (tabId: string) => {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabId === tabId) {
        setActiveTabId(next[next.length - 1]?.id ?? null);
      }
      return next;
    });
  };

  const restartActiveTab = () => {
    if (!activeTabId) {
      createTab();
      return;
    }
    closeTab(activeTabId);
    setTimeout(createTab, 30);
  };

  const handleOpenExternalIterm = async () => {
    if (!envId || !isTauriRuntime()) return;
    try {
      await codexService.openExternalTerminal(envId, cwd);
    } catch {
      // ignore
    }
  };

  if (!envId) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-subtle">
        请先选择运行环境
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-[#232323]">
      {/* 终端标签与工具栏 */}
      <div className="flex items-center justify-between gap-2 border-b border-[#383838] bg-[#292929] px-2 py-1.5 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((t) => {
            const active = t.id === activeTabId;
            return (
              <div
                key={t.id}
                className={`group flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] transition-colors ${
                  active
                    ? "bg-[#383838] font-medium text-[#f1f1f0]"
                    : "text-[#a9a9a7] hover:bg-[#323232] hover:text-[#dedede]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveTabId(t.id)}
                  className="flex items-center gap-1.5"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      t.error ? "bg-[#e97567]" : t.exited ? "bg-[#858585]" : "bg-[#67c587]"
                    }`}
                  />
                  <span>{t.title}</span>
                </button>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => closeTab(t.id)}
                    className="rounded p-0.5 text-[#a3a3a3] opacity-60 hover:bg-[#424242] hover:text-[#f1f1f0] hover:opacity-100"
                    title="关闭标签页"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={createTab}
            className="rounded-lg p-1 text-[#a9a9a7] transition-colors hover:bg-[#383838] hover:text-[#f1f1f0]"
            title="新建交互式终端标签页"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={restartActiveTab}
            className="rounded-lg p-1 text-[#a9a9a7] transition-colors hover:bg-[#383838] hover:text-[#f1f1f0]"
            title="重启当前终端会话"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              const active = tabs.find((t) => t.id === activeTabId);
              if (active?.sessionId && isTauriRuntime()) {
                void codexService.ptyWrite(active.sessionId, "\x0c");
              }
            }}
            className="rounded-lg p-1 text-[#a9a9a7] transition-colors hover:bg-[#383838] hover:text-[#f1f1f0]"
            title="清屏 (Ctrl+L)"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleOpenExternalIterm()}
            className="inline-flex items-center gap-1 rounded-lg bg-[#383838] px-2 py-1 text-[11px] text-[#dedede] transition-colors hover:bg-[#424242]"
            title="在外部 iTerm2 / Terminal.app 中打开当前环境与目录"
          >
            <ExternalLink className="h-3 w-3 text-[#ee967d]" />
            <span>iTerm</span>
          </button>
        </div>
      </div>

      {/* 真实 xterm.js PTY 渲染区 */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {tabs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-[#a9a9a7]">
            <span>暂无活跃终端</span>
            <button
              type="button"
              onClick={createTab}
              className="rounded-xl bg-[#ee967d] px-3 py-1.5 text-xs font-medium text-[#232323]"
            >
              新建交互终端
            </button>
          </div>
        ) : (
          tabs.map((tab) => (
            <SingleTerminalPane
              key={tab.id}
              tab={tab}
              active={tab.id === activeTabId}
              envId={envId}
              cwd={cwd}
              onSessionBound={(tid, sid) =>
                setTabs((prev) =>
                  prev.map((t) => (t.id === tid ? { ...t, sessionId: sid } : t))
                )
              }
              onSessionExited={(tid) =>
                setTabs((prev) =>
                  prev.map((t) => (t.id === tid ? { ...t, exited: true } : t))
                )
              }
              onSessionError={(tid, err) =>
                setTabs((prev) =>
                  prev.map((t) => (t.id === tid ? { ...t, error: err } : t))
                )
              }
            />
          ))
        )}
      </div>
    </div>
  );
};
