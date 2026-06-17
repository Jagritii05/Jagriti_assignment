"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
} from "react";

// shared context for bidirectional click-to-highlight between the
// trace timeline and the chat panel. components write a target id;
// the element with that data-hid attribute gets scrolled to + flashed.

type HighlightCtx = {
  highlighted: string | null;
  highlight: (targetId: string) => void;
};

const Ctx = createContext<HighlightCtx>({
  highlighted: null,
  highlight: () => {},
});

export function HighlightProvider({ children }: { children: React.ReactNode }) {
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const highlight = useCallback((targetId: string) => {
    if (timer.current) clearTimeout(timer.current);
    setHighlighted(targetId);

    // Let React render the highlight class first, then scroll
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-hid="${targetId}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    timer.current = setTimeout(() => setHighlighted(null), 1500);
  }, []);

  return (
    <Ctx.Provider value={{ highlighted, highlight }}>
      {children}
    </Ctx.Provider>
  );
}

export const useHighlight = () => useContext(Ctx);
