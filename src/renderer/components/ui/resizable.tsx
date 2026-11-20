import * as React from "react"
import * as ResizablePrimitive from "react-resizable-panels"

import { cn } from "@/lib/utils"

function ResizablePanelGroup({
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.PanelGroup>) {
  return (
    <ResizablePrimitive.PanelGroup
      data-slot="resizable-panel-group"
      className={cn("flex h-full w-full data-[panel-group-direction=vertical]:flex-col", className)}
      {...props}
    />
  )
}

function ResizablePanel({
  className,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.Panel>) {
  return (
    <ResizablePrimitive.Panel
      data-slot="resizable-panel"
      className={cn("focus-visible:ring-1 focus-visible:ring-ring/50 focus-visible:outline-hidden", className)}
      {...props}
    />
  )
}

/**
 * Resize handle styled for the desktop shell: a 1px neutral line that lights up
 * on hover/drag, with a wider invisible grab zone over both panes.
 */
function ResizableHandle({
  className,
  withHandle,
  children,
  ...props
}: React.ComponentProps<typeof ResizablePrimitive.PanelResizeHandle> & {
  withHandle?: boolean
}) {
  return (
    <ResizablePrimitive.PanelResizeHandle
      data-slot="resizable-handle"
      className={cn(
        "bg-border relative flex w-px items-center justify-center transition-colors outline-none",
        "data-[resize-handle-state=hover]:bg-ring data-[resize-handle-state=drag]:bg-ring data-[resize-handle-active=keyboard]:bg-ring",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-2 after:-translate-x-1/2 after:content-['']",
        "data-[panel-group-direction=vertical]:h-px data-[panel-group-direction=vertical]:w-full",
        "data-[panel-group-direction=vertical]:after:inset-x-0 data-[panel-group-direction=vertical]:after:inset-y-1/2 data-[panel-group-direction=vertical]:after:h-2 data-[panel-group-direction=vertical]:after:w-auto data-[panel-group-direction=vertical]:after:translate-x-0 data-[panel-group-direction=vertical]:after:translate-y-1/2",
        "focus-visible:ring-1 focus-visible:ring-ring/50",
        className
      )}
      {...props}
    >
      {withHandle && (
        <div className="bg-border z-10 flex h-4 w-3 items-center justify-center rounded-xs border">
          <GripVertical />
        </div>
      )}
      {children}
    </ResizablePrimitive.PanelResizeHandle>
  )
}

function GripVertical() {
  return (
    <svg className="size-2.5" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1" fill="currentColor" /><circle cx="10.5" cy="3.5" r="1" fill="currentColor" />
      <circle cx="4.5" cy="7.5" r="1" fill="currentColor" /><circle cx="10.5" cy="7.5" r="1" fill="currentColor" />
      <circle cx="4.5" cy="11.5" r="1" fill="currentColor" /><circle cx="10.5" cy="11.5" r="1" fill="currentColor" />
    </svg>
  )
}

export { ResizablePanelGroup, ResizablePanel, ResizableHandle }
