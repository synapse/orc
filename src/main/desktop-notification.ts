/** The `osascript -e` script that displays a notification. Quotes are escaped for an AppleScript
 * string literal and line breaks collapse to spaces (a notification body is single-line). */
export function appleScriptNotification(title: string, body: string): string {
  const quoted = (value: string) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
  return `display notification ${quoted(body)} with title ${quoted(title)}`;
}
