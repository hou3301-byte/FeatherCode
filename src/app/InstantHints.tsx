import { useEffect } from "react";

// A single delegated tooltip also covers controls rendered in portals. Suppress
// the native delay only while a hint is visible, leaving original titles intact.
export function InstantHints() {
  useEffect(() => {
    const hint = document.createElement("div");
    hint.id = "fc-instant-hint";
    hint.role = "tooltip";
    hint.hidden = true;
    document.body.append(hint);
    let active: HTMLElement | null = null;
    let label = "";
    const clear = () => {
      observer.disconnect();
      if (active) {
        if (active.getAttribute("title") === "") active.title = label;
        if (active.getAttribute("aria-describedby") === hint.id) active.removeAttribute("aria-describedby");
      }
      active = null;
      hint.hidden = true;
      hint.textContent = "";
    };
    const place = () => {
      if (!active) return;
      hint.style.left = "0px";
      hint.style.top = "0px";
      const box = active.getBoundingClientRect();
      const w = hint.offsetWidth, h = hint.offsetHeight;
      const x = Math.min(innerWidth - w - 8, Math.max(8, box.left + (box.width - w) / 2));
      const y = box.bottom + 7 + h <= innerHeight - 8 ? box.bottom + 7 : Math.max(8, box.top - h - 7);
      hint.style.left = x + "px";
      hint.style.top = y + "px";
    };
    const observer = new MutationObserver(() => {
      if (!active?.isConnected || !active.hasAttribute("title")) return clear();
      if (active.title) {
        label = active.title;
        active.title = "";
        hint.textContent = label;
        place();
      }
    });
    const show = (event: Event) => {
      if (event.type === "pointerover") {
        const pointer = event as Partial<PointerEvent>;
        if (pointer.pointerType === "touch" || pointer.buttons) return;
      }
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[title]") : null;
      if (active === target) return;
      clear();
      if (!target?.title || (event.type === "focusin" && !target.matches(":focus-visible"))) return;
      active = target;
      label = target.title;
      target.title = "";
      if (!target.hasAttribute("aria-describedby")) target.setAttribute("aria-describedby",hint.id);
      hint.textContent = label;
      hint.hidden = false;
      place();
      observer.observe(target, {attributes:true, attributeFilter:["title"]});
      observer.observe(document.body, {childList:true,subtree:true});
    };
    const leave = (event: MouseEvent | FocusEvent) => {
      if (active && !(event.relatedTarget instanceof Node && active.contains(event.relatedTarget))) clear();
    };
    const abort = new AbortController();
    const options = {capture:true, signal:abort.signal};
    document.addEventListener("pointerover", show, options);
    document.addEventListener("focusin", show, options);
    document.addEventListener("pointerout", leave, options);
    document.addEventListener("focusout", leave, options);
    document.addEventListener("pointerdown", clear, options);
    document.addEventListener("keydown", clear, options);
    document.addEventListener("scroll", clear, options);
    window.addEventListener("blur", clear, options);
    window.addEventListener("resize", clear, options);
    return () => { abort.abort(); clear(); hint.remove(); };
  }, []);
  return null;
}
