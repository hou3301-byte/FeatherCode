// No global page observers. Only a tab launched for a pending desktop step is bound.
const home = "https://chatgpt.com/";
const menu = "return-to-feathercode";
const key = (id) => "tab-" + id;
const session = chrome.storage.session;
const binding = async (id) => (await session.get(key(id)))[key(id)];
const clear = (id) => session.remove(key(id));
const badge = (tabId, text, title) =>
  Promise.all([chrome.action.setBadgeText({ tabId, text }), chrome.action.setTitle({ tabId, title })]).catch(
    () => {},
  );

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() =>
    chrome.contextMenus.create({
      id: menu,
      title: "交回 FeatherCode 预览",
      contexts: ["selection"],
      documentUrlPatterns: [home + "*"],
    }),
  );
});

async function send(task, action, body = "") {
  const res = await fetch(task.origin + "/" + action, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    headers: { Authorization: "Bearer " + task.ticket, "Content-Type": "text/plain;charset=UTF-8" },
    body,
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error("handoff unavailable");
  return res.text();
}

chrome.runtime.onMessage.addListener(({ ticket }, sender) => {
  const id = sender.tab?.id;
  if (
    id == null ||
    sender.frameId !== 0 ||
    !/^http:\/\/127\.0\.0\.1:\d+\/feathercode-handoff\/$/.test(sender.url?.split("#")[0]) ||
    !/^[0-9a-f]{32}$/.test(ticket)
  )
    return;
  const task = { origin: new URL(sender.url).origin, ticket, expires: Date.now() + 3600000 };
  void (async () => {
    await send(task, "claim");
    await session.set({ [key(id)]: task });
    await chrome.tabs.update(id, { url: home });
  })().catch(() => clear(id));
});

// Injected only into the new ChatGPT tab, in the extension's isolated world.
// Do not overwrite an existing draft, submit the form, or read conversations.
async function fill(text) {
  for (let i = 0; i < 80; i++) {
    if (location.href !== "https://chatgpt.com/") return false;
    const box = document.querySelector('#prompt-textarea[contenteditable="true"], textarea#prompt-textarea');
    if (box && box.getClientRects().length && !box.disabled && !box.readOnly) {
      const value = () => box.value ?? box.innerText;
      if (value().trim() || box.querySelector("img, [contenteditable=false]")) return false;
      box.focus();
      const plain = text.replace(/\r\n?/g, "\n");
      // Rich editors handle their own paste transactions. This DataTransfer
      // is local to the event, never the system clipboard.
      const data = new DataTransfer();
      data.setData("text/plain", plain);
      const paste = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
      if (box.dispatchEvent(paste) && !value().trim()) {
        if (box.tagName === "TEXTAREA") {
          if (!document.execCommand("insertText", false, plain)) return false;
        } else {
          for (const [index, line] of plain.split("\n").entries()) {
            if (index && !document.execCommand("insertLineBreak")) return false;
            if (line && !document.execCommand("insertText", false, line)) return false;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (!box.isConnected) return false;
      // innerText adds extra blank lines between paragraph elements.
      const paragraphs = Array.from(box.children);
      const actual =
        paragraphs.length && paragraphs.every((p) => p.tagName === "P")
          ? paragraphs.map((p) => (p.innerText === "\n" ? "" : p.innerText)).join("\n")
          : value();
      return actual.trim() === plain.trim();
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const filling = new Set();
chrome.tabs.onUpdated.addListener(async (id, info, tab) => {
  if (info.status !== "complete" || tab.url !== home) return;
  const task = await binding(id);
  if (!task || task.filled || filling.has(id) || task.expires < Date.now()) return;
  filling.add(id);
  try {
    const prompt = await send(task, "prompt");
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: fill,
      args: [prompt],
    });
    if (!result?.result) throw new Error("incomplete draft");
    await send(task, "filled");
    await session.set({ [key(id)]: { ...task, filled: true } });
    await badge(id, "待", "点击回复下的交回按钮，或选中文字交回预览");
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ["reply.js"] }).catch(() => {});
  } catch {
    await send(task, "failed").catch(() => {});
    await clear(id);
    await badge(id, "!", "请检查输入框，回到 FeatherCode 重新交接");
  } finally {
    filling.delete(id);
  }
});

function notice(message) {
  const tip = document.createElement("div");
  tip.textContent = message;
  tip.style.cssText =
    "position:fixed;top:56px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#222;color:white;padding:11px 18px;border-radius:12px;font:14px system-ui;pointer-events:none";
  document.body.appendChild(tip);
  setTimeout(() => tip.remove(), 3000);
}

const returning = new Set();
async function deliver(tab, selected) {
  if (!tab?.url?.startsWith(home) || returning.has(tab.id)) return;
  const id = tab.id;
  const run = (func, ...args) => chrome.scripting.executeScript({ target: { tabId: id }, func, args });
  const say = (message) => run(notice, message).catch(() => {});
  returning.add(id);
  try {
    const task = await binding(id);
    if (!task?.filled || task.expires < Date.now()) return say("请从 FeatherCode 的待交接步骤打开专用标签页");
    // Explicit user selection only. Preserve paragraph breaks that some
    // Chromium context menus collapse. Never query messages on the page.
    const [{ result }] = await run(() => window.getSelection()?.toString());
    const text = result || selected || "";
    if (!text.trim()) return say("请先选中要交回的文字");
    if (new TextEncoder().encode(text).length > 2097152) return say("交付内容超过 2 MB，请缩短选区");
    await send(task, "return", text);
    await chrome.tabs.sendMessage(id, { type: "finished" }).catch(() => {});
    await clear(id);
    await badge(id, "✓", "已交回 FeatherCode");
    await say("已交回 FeatherCode，检查内容后确认交接");
  } catch {
    await say("未能交回，请检查 FeatherCode 中的任务状态");
  } finally {
    returning.delete(id);
  }
}

// Only scripts in a bound top-level ChatGPT tab can request a direct delivery.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const id = sender.tab?.id;
  if (
    message.type !== "deliver-reply" ||
    id == null ||
    sender.frameId !== 0 ||
    !sender.url?.startsWith(home) ||
    !sender.tab.active ||
    returning.has(id)
  )
    return;
  returning.add(id);
  void (async () => {
    const task = await binding(id);
    if (!task?.filled || task.expires < Date.now() || typeof message.text !== "string") return false;
    await send(task, "deliver", message.text);
    await clear(id);
    await badge(id, "✓", "已交回 FeatherCode");
    return true;
  })()
    .then(respond, () => respond(false))
    .finally(() => returning.delete(id));
  return true;
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === menu && !info.frameId) void deliver(tab, info.selectionText);
});
chrome.action.onClicked.addListener((tab) => void deliver(tab));
chrome.tabs.onRemoved.addListener(async (id) => {
  const task = await binding(id);
  if (!task) return;
  await clear(id);
  await send(task, "failed").catch(() => {});
});
