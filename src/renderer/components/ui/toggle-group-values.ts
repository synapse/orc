/** Pure adapters between the wrapper's legacy Radix-shaped ToggleGroup API
 *  (type: "single" | "multiple", string value) and Base UI's (multiple: boolean,
 *  always an array of values). Kept pure so the normalisation is unit-testable. */

export type ToggleGroupType = "single" | "multiple"

export function toggleGroupValueToArray(
  value: string | string[] | undefined,
  type: ToggleGroupType
): string[] | undefined {
  if (value === undefined) return undefined
  if (type === "single") {
    const single = typeof value === "string" ? value : value[0]
    return single ? [single] : []
  }
  return typeof value === "string" ? (value ? [value] : []) : [...value]
}

export function toggleGroupArrayToValue(
  array: string[],
  type: ToggleGroupType
): string | string[] {
  return type === "single" ? (array[0] ?? "") : [...array]
}
