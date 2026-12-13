import * as React from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { SidebarLeftIcon } from "@hugeicons/core-free-icons";

import { cn } from "@/lib/utils";
import { LiquidGlass } from "@/components/ui/glass-sidebar-utils/liquid-glass";
import {
  SidebarContext,
  useGlassSidebar,
} from "@/components/ui/glass-sidebar-utils/sidebar-context";

type GlassSidebarProps = React.HTMLAttributes<HTMLElement> & {
  collapsed?: boolean;
  defaultCollapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
};

function GlassSidebar({
  className,
  children,
  collapsed: controlledCollapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  ...props
}: GlassSidebarProps) {
  const [uncontrolledCollapsed, setUncontrolledCollapsed] =
    React.useState(defaultCollapsed);

  const isControlled = controlledCollapsed !== undefined;
  const collapsed = isControlled ? controlledCollapsed : uncontrolledCollapsed;

  const setCollapsed = React.useCallback(
    (value: boolean) => {
      if (!isControlled) setUncontrolledCollapsed(value);
      onCollapsedChange?.(value);
    },
    [isControlled, onCollapsedChange],
  );

  return (
    <SidebarContext.Provider value={{ collapsed, setCollapsed }}>
      <LiquidGlass asChild>
        <aside
          data-collapsed={collapsed}
          className={cn(
            "relative flex h-fit w-[232px] shrink-0 flex-col overflow-hidden rounded-[28px] border border-[var(--bv-line)] p-2 text-[var(--glass-foreground)] select-none",
            "transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
            collapsed && "w-[68px]",
            className,
          )}
          {...props}
        >
          {children}
        </aside>
      </LiquidGlass>
    </SidebarContext.Provider>
  );
}

function GlassSidebarHeader({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mb-1 flex h-11 w-full items-center overflow-hidden",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

function GlassSidebarGroup({
  className,
  label,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { label?: string }) {
  const { collapsed } = useGlassSidebar();

  return (
    <div className={cn("flex w-full flex-col gap-1", className)} {...props}>
      {label && (
        <div
          className={cn(
            "overflow-hidden px-4 pt-1 pb-0.5 text-[11px] font-semibold tracking-wider whitespace-nowrap text-[color-mix(in_srgb,var(--glass-foreground)_55%,transparent)] uppercase transition-[opacity,max-height] duration-200",
            collapsed ? "max-h-0 opacity-0" : "max-h-6 opacity-100",
          )}
        >
          {label}
        </div>
      )}
      {children}
    </div>
  );
}

type GlassSidebarItemProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: React.ReactNode;
  active?: boolean;
  badge?: React.ReactNode;
};

function GlassSidebarItem({
  className,
  icon,
  active,
  badge,
  children,
  ...props
}: GlassSidebarItemProps) {
  const { collapsed } = useGlassSidebar();

  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      title={collapsed && typeof children === "string" ? children : undefined}
      className={cn(
        "group relative flex h-11 w-full items-center overflow-hidden rounded-[16px] text-[0.94rem] font-medium whitespace-nowrap outline-none",
        "transition-[background-color,color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        // L'icona è posizionata in assoluto a sinistra: il padding sinistro
        // fisso riserva il suo spazio, così non dipende dall'animazione di larghezza.
        collapsed ? "pr-0 pl-[50px]" : "pr-3 pl-[50px]",
        "text-[color-mix(in_srgb,var(--glass-foreground)_75%,transparent)] hover:bg-[var(--glass-highlight)] hover:text-[var(--glass-foreground)] active:scale-[0.97]",
        active &&
          "bg-[var(--bv-red)] font-semibold text-white hover:bg-[var(--bv-red)] hover:text-white",
        className,
      )}
      {...props}
    >
      {icon && (
        // Box di larghezza fissa = larghezza interna della sidebar chiusa:
        // l'icona resta sempre centrata e ferma, apri o chiudi il menu.
        <span className="absolute inset-y-0 left-0 grid w-[50px] place-items-center">
          {icon}
        </span>
      )}
      <span
        className={cn(
          "overflow-hidden text-left transition-[max-width,opacity] duration-200 ease-out",
          collapsed
            ? "pointer-events-none max-w-0 opacity-0"
            : "max-w-[160px] flex-1 truncate opacity-100",
        )}
      >
        {children}
      </span>
      {badge !== undefined && (
        <span
          className={cn(
            "overflow-hidden rounded-full bg-[var(--glass-highlight)] text-xs font-semibold text-[var(--glass-foreground)] transition-[max-width,padding,opacity] duration-150",
            collapsed
              ? "pointer-events-none max-w-0 px-0 py-0 opacity-0"
              : "ml-auto max-w-12 shrink-0 px-2 py-0.5 opacity-100",
          )}
        >
          {badge}
        </span>
      )}
    </button>
  );
}

function GlassSidebarToggle({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { collapsed, setCollapsed } = useGlassSidebar();

  return (
    <button
      type="button"
      onClick={() => setCollapsed(!collapsed)}
      aria-label={collapsed ? "Espandi menu" : "Riduci menu"}
      title={collapsed ? "Espandi menu" : "Riduci menu"}
      className={cn(
        "relative flex h-11 w-full shrink-0 items-center overflow-hidden rounded-[16px] text-[color-mix(in_srgb,var(--glass-foreground)_75%,transparent)] outline-none",
        "transition-[background-color,color,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]",
        collapsed ? "pr-0 pl-[50px]" : "pr-3 pl-[50px]",
        "hover:bg-[var(--glass-highlight)] hover:text-[var(--glass-foreground)] active:scale-95",
        className,
      )}
      {...props}
    >
      <span className="absolute inset-y-0 left-0 grid w-[50px] place-items-center">
        <HugeiconsIcon
          icon={SidebarLeftIcon}
          className={cn(
            "h-[19px] w-[19px] transition-transform duration-300",
            collapsed && "rotate-180",
          )}
        />
      </span>
      <span
        className={cn(
          "overflow-hidden text-sm font-semibold tracking-tight text-[color-mix(in_srgb,var(--glass-foreground)_85%,transparent)] transition-[max-width,opacity] duration-200 ease-out",
          collapsed
            ? "pointer-events-none max-w-0 opacity-0"
            : "max-w-[140px] truncate opacity-100",
        )}
      >
        Registro
      </span>
    </button>
  );
}

function GlassSidebarFooter({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "mt-1.5 flex flex-col gap-1 border-t border-[var(--bv-line)] pt-1.5",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export {
  GlassSidebar,
  GlassSidebarHeader,
  GlassSidebarGroup,
  GlassSidebarItem,
  GlassSidebarFooter,
  GlassSidebarToggle,
};

export default GlassSidebar;