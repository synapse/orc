import * as React from "react"
import { cn } from "@/lib/utils"
import { CircleIcon } from "lucide-react"
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group"
import { Radio as RadioPrimitive } from "@base-ui/react/radio"

function RadioGroup<Value = any>({
  className,
  value,
  defaultValue,
  onValueChange,
  ...props
}: Omit<
    React.ComponentProps<typeof RadioGroupPrimitive>,
    "value" | "defaultValue" | "onValueChange"
  > & {
    value?: Value
    defaultValue?: Value
    onValueChange?: (value: Value) => void
  }) {
  // Base UI's onValueChange also passes an eventDetails second argument; the
  // wrapper keeps the single-argument shape Radix consumers were written against.
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      {...props}
      className={cn("grid gap-3", className)}
      value={value}
      defaultValue={defaultValue}
      onValueChange={
        onValueChange ? (next) => onValueChange(next as Value) : undefined
      }
    />
  )
}

function RadioGroupItem({
  className,
  ...props
}: React.ComponentProps<typeof RadioPrimitive.Root>) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      className={cn(
        "aspect-square size-4 shrink-0 rounded-full border border-input text-primary shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    >
      <RadioPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="relative flex items-center justify-center"
      >
        <CircleIcon className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 fill-primary" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  )
}

export { RadioGroup, RadioGroupItem }
