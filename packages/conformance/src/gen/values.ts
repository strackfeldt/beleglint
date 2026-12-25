// Values that engines are likely to treat differently, for the corpus (unusual.ts) and the fuzzer (mutate.ts).
const NBSP = "\u00a0"
export type Change = readonly [label: string, change: (old: string) => string]
const to = (label: string, value: string): Change => [label, () => value]

/** The first ones are for every place, the others by turns. */
export const TEXTS: ReadonlyArray<Change> = [
  to("nbsp", NBSP),
  ["nbsp-after", (v) => v + NBSP],
  ["nbsp-before", (v) => NBSP + v],
  ["blanks-around", (v) => ` \n\t${v} \r\n`],
  to("blanks", " \t\n "),
  to("em-space", "\u2003"),
  to("ideographic-space", "\u3000"),
  to("next-line", "\u0085"),
  to("line-separator", "\u2028"),
  to("byte-order-mark", "\ufeff"),
  to("zero-width-space", "\u200b"),
  to("emoji", "😀"),
  to("two-emoji", "😀😀"),
  ["emoji-after", (v) => v + "😀"],
  ["nbsp-inside", (v) => v.slice(0, 2) + NBSP + v.slice(2)],
  ["newline-inside", (v) => v.slice(0, 2) + "\n" + v.slice(2)],
  to("fullwidth-digits", "１２３４５"),
  to("arabic-digits", "٣٤٥"),
  to("mathematical-digits", "𝟏𝟐𝟑"),
  to("sharp-s", "ßŉİıǆ"),
  to("combining", "e\u0301\u0323"),
  ["lower-case", (v) => v.toLowerCase()],
  ["fullwidth-letter", (v) => "Ａ" + v],
  to("punctuation", "|#~^\\$1[](){}"),
  // Newer than Saxon's tables: Georgian and Cherokee small letters, and digits of Garay.
  to("newer-letters", "აᲐꭰ\u{10D40}"),
  to("sigmas", "ΟΔΟΣ ΣΣ"),
  // Everything that means something in XML, JavaScript or a regular expression.
  to("markup", `]]><&>"'</v><!--$1$&\\1{}`),
  ["markup-after", (v) => ` ${v}]]> `],
  to("long", "Straße 😀 ".repeat(120)),
]
export const MORE = "0000000000000000001"
export const NUMBERS: ReadonlyArray<Change> = [
  // A little more than before, in a digit that a double does not have.
  ["more", (v) => (v.includes(".") ? v : v + ".") + MORE],
  ["less", (v) => (/^-?0*\.?0*$/.test(v) ? "-0." + MORE : v.replace(/\d(?=[.0]*$)/, (d) => String(Number(d) - 1)).replace(/^([^.]*)$/, "$1.").replace(/0*$/, (z) => "9".repeat(z.length + 19)))],
  ["huge", (v) => "1000000000000000" + (v.includes(".") ? v.slice(v.indexOf(".")) : "")],
  to("minus-zero", "-0.00"),
  ["zeros-after", (v) => (v.includes(".") ? v : v + ".") + "0".repeat(20)],
  ["zeros-before", (v) => v.replace(/^-?/, (s) => s + "000000000000000000")],
  ["plus", (v) => (v.startsWith("-") ? v : "+" + v)],
  to("half-cent", "1.005"),
  to("below-half-cent", "1.0049999999999999999"),
  to("small", "0.0000001"),
  to("point-first", ".5"),
  to("point-last", "5."),
  to("minus-point-first", "-.5"),
  to("beyond-2-53", "9007199254740993"),
  to("beyond-2-53-cents", "90071992547409.93"),
  to("beyond-2-64", "18446744073709551617.01"),
  to("nines", "99999999999999999999.99"),
  ["blanks-around", (v) => ` \n${v}\t`],
  ["nbsp-after", (v) => v + NBSP],
  to("exponent", "1e2"),
  to("not-a-number", "NaN"),
  to("infinite", "INF"),
  to("arabic", "٣"),
  to("very-long", "1" + "0".repeat(60) + "." + "0".repeat(60) + "1"),
]
export const DATES: ReadonlyArray<Change> = [
  to("no-such-day", "2026-02-30"),
  // A digit in Unicode 16, but not for Saxon.
  ["newer-digit", (v) => v[0] + "\u{10D40}" + v.slice(2)],
  to("no-leap-year", "1900-02-29"),
  ["utc", (v) => v + "Z"],
  ["time-zone", (v) => v + "+14:00"],
  ["blanks-around", (v) => ` ${v}\n`],
  ["nbsp-after", (v) => v + NBSP],
  to("year-26", "0026-01-01"),
  to("year-12026", "12026-01-01"),
  to("no-such-day-short", "20260230"),
  to("arabic", "٢٠٢٦-٠١-٠١"),
]

/** For attributes of type xs:anyURI, of which the upstream invoices have none. */
export const URIS = ["http://example.com/a b", "%zz", "%", "http://[x", "http://a:b/", "://", "1:a", "a%20b", "#a#b", "\\", "|", "{}", "ß", NBSP, " http://example.com ", "http://exa mple", "😀", "", "urn:x:ü", "http://example.com/?a=[1]", "http://[::ffff:192.168.01.01]", "http://[1:2:3:4:5:6:7::]", "http://[1::2.3.4.256]", "http://exa]]>mple", " a&b ", "//", "a:", ":a", "mailto:", "?", "http://", "http:///x", "^", "<a>", "\u0085", "http://1.2.3.4.5/", "file:///c:\\x", "http://[::1]/", "http://[::1]:80/", "http://[::1]:99999/", "http://u@[::1]", "http://[1.2]/", "//[::1]", "http://a[1]/", "a/b[1]", "a:b[1]", "a:/b[1]", "a?b?c", "a#b?[1]", "http:#a", "http:?a", "1a:b", "a_b:c", "ß:a", "/a:b", "?a:b", "#a:b", "///", "//?", "http://#", "a%2", "%C3%9F", "http://a@b@c/", "'", "a'b:[", "]"]

/** Binary data; the invoices with attachments in the corpus are few. */
export const BINARY: ReadonlyArray<Change> = ["QUJD", "Q$UJD", "QU\u00a0JD", "QU J\nD", "QU\tJ\rD", "QUJ", "QUI=", "QUJ=", "QU=D", "Q===", "QUJD====", "QUJD=", "Ａ", "Q U I =", "-_-_", "", " ", "\u2003", "=", "QUJD😀"].map((v, i) => to(`base64-${i}`, v))
