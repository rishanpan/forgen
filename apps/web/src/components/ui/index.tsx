import * as D from "@radix-ui/react-dialog";
import * as M from "@radix-ui/react-dropdown-menu";
import * as T from "@radix-ui/react-tooltip";
import { cva } from "class-variance-authority";
import type { ComponentProps, ReactNode } from "react";
import { X, LoaderCircle, AlertCircle, RefreshCw } from "lucide-react";
import { cn, message } from "@/lib/utils";
const button = cva("btn", {
  variants: {
    variant: {
      primary: "primary",
      quiet: "quiet",
      secondary: "secondary",
      danger: "danger",
    },
  },
  defaultVariants: { variant: "primary" },
});
export function Button({
  variant,
  busy,
  children,
  className,
  disabled,
  type = "button",
  ...props
}: ComponentProps<"button"> & {
  variant?: "primary" | "quiet" | "secondary" | "danger";
  busy?: boolean;
}) {
  return (
    <button
      type={type}
      className={cn(button({ variant }), className)}
      disabled={disabled || busy}
      aria-busy={busy}
      {...props}
    >
      {busy && <LoaderCircle className="spin" />}
      {children}
    </button>
  );
}
export function Icon({
  label,
  children,
  className,
  ...props
}: ComponentProps<"button"> & { label: string }) {
  return (
    <T.Root>
      <T.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className={cn("icon", className)}
          {...props}
        >
          {children}
        </button>
      </T.Trigger>
      <T.Portal>
        <T.Content sideOffset={6} className="tip">
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
  busy?: boolean;
}) {
  return (
    <D.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <D.Portal>
        <D.Overlay className="scrim" />
        <D.Content
          aria-describedby={undefined}
          className={cn("modal", wide && "wide")}
        >
          <div className="row between">
            <D.Title>{title}</D.Title>
            <D.Close className="icon" aria-label="Close dialog" disabled={busy}>
              <X />
            </D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
export function Menu({
  label,
  trigger,
  children,
  className,
  align = "end",
}: {
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  className?: string;
  align?: "start" | "center" | "end";
}) {
  return (
    <M.Root>
      <M.Trigger aria-label={label} className={className ?? "icon"}>
        {trigger}
      </M.Trigger>
      <M.Portal>
        <M.Content
          className="menu"
          align={align}
          sideOffset={6}
          collisionPadding={8}
        >
          {children}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}
export const Action = M.Item;
export const Separator = M.Separator;
export function Failure({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  return (
    <div className="failure" role="alert">
      <AlertCircle />
      <span>{message(error)}</span>
      {retry && (
        <Button variant="secondary" onClick={retry}>
          <RefreshCw />
          Retry
        </Button>
      )}
    </div>
  );
}
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="loading">
      <LoaderCircle className="spin" />
      {label}
    </div>
  );
}
export function Skeleton() {
  return (
    <div
      className="cards"
      role="group"
      aria-busy="true"
      aria-label="Loading models"
    >
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="skeleton" />
      ))}
    </div>
  );
}
