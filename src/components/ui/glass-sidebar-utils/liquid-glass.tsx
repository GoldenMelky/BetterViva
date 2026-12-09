import * as React from "react";
import { Slot } from "radix-ui";

import { cn } from "@/lib/utils";

type LiquidGlassProps = React.HTMLAttributes<HTMLDivElement> & {
  asChild?: boolean;
  variant?: "default" | "frosted";
  shadow?: boolean;
  bezel?: number;
  tint?: string;
};

export function LiquidGlass({
  className,
  children,
  asChild = false,
  variant = "default",
  shadow = true,
  bezel = 0,
  tint,
  style,
  ...props
}: LiquidGlassProps) {
  const Comp = asChild ? Slot.Root : "div";

  const backgroundColor =
    tint ??
    (variant === "frosted"
      ? "var(--glass-tint-frosted)"
      : "var(--glass-tint)");

  const boxShadowParts: string[] = ["var(--glass-rim)"];
  if (shadow) {
    boxShadowParts.push("var(--glass-shadow)");
  }
  if (bezel > 0) {
    boxShadowParts.push(
      `inset 0 0 ${Math.round(bezel)}px var(--glass-highlight)`,
    );
  }

  return (
    <Comp
      style={{
        backgroundColor,
        boxShadow: boxShadowParts.join(", "),
        ...style,
      }}
      className={cn(
        "backdrop-blur-xl backdrop-saturate-150",
        className,
      )}
      {...props}
    >
      {children}
    </Comp>
  );
}