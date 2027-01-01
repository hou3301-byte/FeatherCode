import { useLayoutEffect, useRef, type ReactNode } from "react";

// Critically damped response. Reversing halfway keeps the instantaneous
// velocity, and a single CSS variable drives both the arrow and the rows.
export function ProjectFold({ open, children }: { open: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const spring = useRef({ value: Number(open), velocity: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const state = spring.current;
    const target = Number(open);
    const paint = () => {
      el.style.setProperty("--fold", String(state.value));
      el.style.setProperty("--fold-rows", Math.max(0, Math.min(1, state.value)) + "fr");
    };
    if (
      !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ||
      (state.value === target && state.velocity === 0)
    ) {
      state.value = target;
      state.velocity = 0;
      paint();
      return;
    }
    const omega = (2 * Math.PI) / (open ? 0.34 : 0.28);
    let last = performance.now();
    let frame = 0;
    function advance(time: number) {
      const dt = Math.max(0, time - last) / 1000;
      last = time;
      const offset = state.value - target;
      const slope = state.velocity + omega * offset;
      const decay = Math.exp(-omega * dt);
      state.value = target + (offset + slope * dt) * decay;
      state.velocity = (state.velocity - omega * slope * dt) * decay;
      if (Math.abs(state.value - target) < 0.001 && Math.abs(state.velocity) < omega * 0.001) {
        state.value = target;
        state.velocity = 0;
      } else frame = requestAnimationFrame(advance);
      paint();
    }
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return (
    <div className="space-y-0.5" ref={ref}>
      {children}
    </div>
  );
}
