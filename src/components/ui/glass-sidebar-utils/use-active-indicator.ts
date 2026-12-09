import * as React from "react";

export type IndicatorRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function useActiveIndicator(
  containerRef: React.RefObject<HTMLElement | null>,
  selector: string,
): IndicatorRect | null {
  const [rect, setRect] = React.useState<IndicatorRect | null>(null);

  const update = React.useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      setRect(null);
      return;
    }

    const activeEl = container.querySelector<HTMLElement>(selector);
    if (!activeEl) {
      setRect(null);
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();

    setRect({
      left: activeRect.left - containerRect.left + container.scrollLeft,
      top: activeRect.top - containerRect.top + container.scrollTop,
      width: activeRect.width,
      height: activeRect.height,
    });
  }, [containerRef, selector]);

  React.useLayoutEffect(() => {
    update();

    const container = containerRef.current;
    if (!container) return;

    const resizeObserver = new ResizeObserver(() => {
      update();
    });
    resizeObserver.observe(container);

    const mutationObserver = new MutationObserver(() => {
      update();
    });
    mutationObserver.observe(container, {
      attributes: true,
      subtree: true,
      attributeFilter: ["aria-current", "data-collapsed", "class", "style"],
    });

    window.addEventListener("resize", update);

    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [containerRef, update]);

  return rect;
}