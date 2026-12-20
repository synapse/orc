import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"

/**
 * shadcn/ui sidebar primitives, minimal set for hierarchical in-app docs.
 * Styles lean on the app theme (accent/muted/border) instead of sidebar-specific
 * CSS variables, which the app does not define.
 */

function Sidebar({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar"
      className={cn("flex h-full min-h-0 w-full shrink-0 flex-col border-r bg-sidebar", className)}
      {...props}
    />
  )
}

function SidebarContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      className={cn("flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto p-2", className)}
      {...props}
    />
  )
}

function SidebarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group"
      className={cn("flex w-full min-w-0 flex-col gap-1 p-2", className)}
      {...props}
    />
  )
}

function SidebarGroupLabel({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-label"
      className={cn("flex h-6 shrink-0 items-center px-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase", className)}
      {...props}
    />
  )
}

function SidebarMenu({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu"
      className={cn("flex w-full min-w-0 flex-col gap-0.5", className)}
      {...props}
    />
  )
}

function SidebarMenuItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-item"
      className={cn("group/menu-item relative flex w-full min-w-0 list-none flex-col items-stretch", className)}
      {...props}
    />
  )
}

const sidebarMenuButtonVariants = cva(
  "flex w-full min-w-0 items-center gap-2 rounded-md text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring aria-current:bg-primary/10 aria-current:text-foreground aria-current:font-medium [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "text-foreground hover:bg-accent hover:text-accent-foreground",
        outline: "border hover:bg-accent hover:text-accent-foreground",
      },
      size: {
        default: "h-8 px-2 has-[>svg]:px-2",
        lg: "h-9 px-2",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function SidebarMenuButton({
  className,
  variant = "default",
  size = "default",
  isActive = false,
  render,
  ...props
}: useRender.ComponentProps<"button"> &
  VariantProps<typeof sidebarMenuButtonVariants> & {
    isActive?: boolean
  }) {
  return useRender({
    defaultTagName: "button",
    render,
    props: mergeProps<"button">(
      {
        "data-slot": "sidebar-menu-button",
        "data-active": isActive ? true : undefined,
        className: cn(sidebarMenuButtonVariants({ variant, size, className }), isActive && "bg-primary/10 font-medium text-foreground"),
      } as React.ComponentProps<"button">,
      props
    ),
  })
}

function SidebarMenuSub({ className, ...props }: React.ComponentProps<"ul">) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      className={cn("mx-3 mt-0.5 flex w-full min-w-0 translate-x-px flex-col gap-0.5 border-l pl-2", className)}
      {...props}
    />
  )
}

function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<"li">) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      className={cn("relative flex w-full min-w-0 list-none", className)}
      {...props}
    />
  )
}

function SidebarMenuSubButton({
  className,
  ...props
}: React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="sidebar-menu-sub-button"
      className={cn(
        "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-xs font-medium text-foreground/80 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring aria-current:bg-primary/10 aria-current:font-semibold aria-current:text-foreground hover:bg-accent hover:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
        className
      )}
      {...props}
    />
  )
}

export {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
}
