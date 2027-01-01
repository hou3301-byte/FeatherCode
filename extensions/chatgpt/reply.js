// Runs only in the isolated world of a tab opened for this workflow.
// Observe structure, never message text. Only a trusted click transfers a turn.
(() => {
  if (globalThis.featherReplyInstalled) return;
  globalThis.featherReplyInstalled = true;
  const role = '[data-message-author-role="assistant"]';
  const hosts = new Map();
  let sending = false,
    closed = false,
    scheduled = false;
  let conversation = location.pathname;
  const inConversation = () => {
    if (conversation === "/" && /^\/c\/[^/]+\/?$/.test(location.pathname)) conversation = location.pathname;
    return location.pathname === conversation;
  };
  function finish() {
    closed = true;
    observer.disconnect();
    clearTimeout(expiration);
    for (const host of hosts.values()) host.remove();
    hosts.clear();
  }
  function completed(node) {
    const turn = node.closest('[data-testid^="conversation-turn-"],article') || node.parentElement;
    return (
      turn &&
      turn.querySelector('[data-testid="copy-turn-action-button"]') &&
      !turn.matches('.result-streaming,[aria-busy="true"]') &&
      !turn.querySelector('.result-streaming,[aria-busy="true"]') &&
      Array.from(turn.querySelectorAll(role)).at(-1) === node
    );
  }
  function add(node) {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent =
      ':host{display:block;margin:9px 0 4px;color:inherit}button{display:inline-flex;align-items:center;gap:6px;cursor:pointer;font:500 12px/1.5 system-ui;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 17%,transparent);border-radius:9px;padding:5px 10px}button:hover{background:color-mix(in srgb,currentColor 7%,transparent)}button:disabled{cursor:default;opacity:.65}button:after{content:"↗";font-size:14px}';
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "交回 FeatherCode";
    button.title = "交付这条回复并继续工作流，后续 Agent 可能消耗额度";
    root.append(style, button);
    node.after(host);
    hosts.set(node, host);
    button.addEventListener("click", async (event) => {
      if (
        !event.isTrusted ||
        !navigator.userActivation.isActive ||
        sending ||
        closed ||
        !inConversation() ||
        !host.isConnected ||
        !completed(node)
      )
        return;
      // The user chose this single, visible reply. Exclude surrounding controls.
      if (!node.matches(role) || node.nextElementSibling !== host || !node.getClientRects().length) return;
      const parts = Array.from(node.querySelectorAll(".markdown")).filter(
        (part) => part.getClientRects().length && !part.parentElement.closest(".markdown"),
      );
      const text = parts.length ? parts.map((part) => part.innerText).join("\n\n") : node.innerText;
      if (!text.trim() || new TextEncoder().encode(text).length > 2097152) {
        button.textContent = "内容为空或超过 2 MB";
        return;
      }
      sending = true;
      button.disabled = true;
      button.textContent = "正在交回…";
      try {
        const ok = await chrome.runtime.sendMessage({ type: "deliver-reply", text });
        if (!ok) throw new Error("expired");
        observer.disconnect();
        button.textContent = "已交回 FeatherCode";
        setTimeout(finish, 1800);
      } catch {
        button.textContent = "未交回，请检查任务后重试";
        button.disabled = false;
        sending = false;
      }
    });
  }
  function sync() {
    scheduled = false;
    if (closed || sending) return;
    if (!inConversation()) return finish();
    for (const [node, host] of hosts) {
      if (!host.isConnected || !node.isConnected || !completed(node)) {
        host.remove();
        hosts.delete(node);
      }
    }
    for (const node of document.querySelectorAll(role)) {
      if (!hosts.has(node) && completed(node)) add(node);
    }
  }
  const observer = new MutationObserver(() => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(sync);
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "aria-busy", "data-message-author-role", "data-testid"],
  });
  const expiration = setTimeout(finish, 3600000);
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === "finished") finish();
  });
  sync();
})();
