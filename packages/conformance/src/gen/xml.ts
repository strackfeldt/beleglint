// Tiny XML string builders shared by the UBL and CII serialisers.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

/** Element with pre-built content; "" when content is undefined. */
export const el = (name: string, content: string | undefined, attrs: Record<string, string> = {}) =>
  content === undefined ? "" : `<${name}${Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join("")}>${content}</${name}>`

/** Element with escaped text; "" when text is undefined. */
export const t = (name: string, text: string | undefined, attrs: Record<string, string> = {}) => (text === undefined ? "" : el(name, esc(text), attrs))
