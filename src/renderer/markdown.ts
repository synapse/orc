import { Marked } from 'marked';

/**
 * Render plan-ish untrusted Markdown for the dialog's rendered pane.
 *
 * marked does not sanitize: raw HTML blocks and inline tags pass straight through, and
 * javascript:/data: hrefs are not filtered. This renderer escapes raw HTML to text and
 * only allows http/https/mailto/tel (plus relative and anchor references) in link and
 * image URLs, so the output is safe to inject as innerHTML.
 */
const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** Only allow-preferred schemes; relative references and anchors carry no scheme. */
function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('\\')) return null;
  const scheme = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/)?.[1].toLowerCase();
  if (scheme && !['http', 'https', 'mailto', 'tel'].includes(scheme)) return null;
  try {
    return encodeURI(trimmed).replace(/%25/g, '%');
  } catch {
    return null;
  }
}

function markdownRenderer(linkImages: boolean) {
  return new Marked({
    renderer: {
      html: ({ text }) => escapeHtml(text),
      link: function ({ href, title, text, tokens }) {
        const inner = tokens?.length ? this.parser.parseInline(tokens) : escapeHtml(text ?? '');
        const safe = safeHref(href);
        if (!safe) return inner;
        let html = `<a href="${escapeHtml(safe)}"`;
        if (title) html += ` title="${escapeHtml(title)}"`;
        return `${html}>${inner}</a>`;
      },
      image: function ({ href, title, text, tokens }) {
        // Plain-text alt: markup must never reach the attribute or the fallback path.
        const alt = tokens?.length ? this.parser.parseInline(tokens, this.parser.textRenderer) : (text ?? '');
        const safe = safeHref(href);
        if (!safe) return escapeHtml(alt);
        if (linkImages) {
          // Release notes arrive automatically. Let an explicit click fetch an image rather than
          // silently making a network request just by opening the changelog.
          const label = escapeHtml(alt || title || 'Image');
          return title
            ? `<a href="${escapeHtml(safe)}" title="${escapeHtml(title)}">${label}</a>`
            : `<a href="${escapeHtml(safe)}">${label}</a>`;
        }
        let html = `<img src="${escapeHtml(safe)}" alt="${escapeHtml(alt)}"`;
        if (title) html += ` title="${escapeHtml(title)}"`;
        return `${html}>`;
      },
    },
  });
}
const md = markdownRenderer(false);
const mdLinks = markdownRenderer(true);

/**
 * What the plan pane renders: the message framing (e.g. "Review this plan: <plan>") until the user
 * edits the response field, after which the edited text is what shows. The message is redundant with
 * the response when they are the same text, so that case renders the response.
 */
export function planPaneText(text: string, defaultText: string, message: string): string {
  return text === defaultText && message && message !== defaultText ? message : text;
}

export function renderMarkdown(text: string, options?: { images?: 'embed' | 'link' }): string {
  return (options?.images === 'link' ? mdLinks : md).parse(text, { async: false }) as string;
}
