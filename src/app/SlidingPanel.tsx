import { useEffect, useState, type ReactNode } from "react";

// The outer slot participates in layout. Keep its contents at full width until
// the transition ends, so lists and editor controls don't wrap during a fold.
export function SlidingPanel({
  open,
  side,
  width,
  filled,
  children,
}: {
  open: boolean;
  side: "left" | "right";
  width: string;
  filled?: boolean;
  children: ReactNode;
}) {
  const [present, setPresent] = useState(open);
  useEffect(() => {
    if (open) return setPresent(true);
    if (!window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches) return setPresent(false);
    const timer = setTimeout(() => setPresent(false), 330);
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <div
      className="fc-slide-slot"
      data-side={side}
      inert={!open}
      style={{ width: open ? width : 0, opacity: open ? 1 : 0 }}
    >
      {(open || present) && (
        <div className={filled ? "fc-inspector-full" : "relative h-full shrink-0"} style={{ width:filled?"100vw":width }}>
          {children}
        </div>
      )}
    </div>
  );
}
