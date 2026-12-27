// The accent colour, and what can be read on it and in it.
import type { Ink } from "./blocks.ts"

type Rgb = readonly [red: number, green: number, blue: number]
const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

export const parseColor = (s: string): Rgb => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as unknown as Rgb

/** Relative luminance as in WCAG 2. */
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
/** Darker in small steps, until text of this colour can be read on white. */
const readable = (c: Rgb): Rgb => {
  let out = c
  for (let k = 1; contrast(out, WHITE) < 4.5; k -= 0.02) out = c.map((v) => Math.round(v * k)) as unknown as Rgb
  return out
}

export const inksOf = (accent: Rgb): Readonly<Record<Ink, Rgb>> => ({
  text: BLACK,
  muted: [92, 92, 92],
  line: [205, 205, 205],
  accent,
  accentText: readable(accent),
  // One of them always has a contrast of at least 4.58.
  onAccent: contrast(accent, WHITE) >= contrast(accent, BLACK) ? WHITE : BLACK,
})
