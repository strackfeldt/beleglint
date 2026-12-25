// Invoices whose specification identifier is not simply one text: divided by a comment or processing
// instruction, in CDATA, with more after it. Which rules a document is checked with depends on it.
import type { CorpusItem } from "../corpus.ts"

const FIELD = /(<(?:\w+:)?(?:CustomizationID|GuidelineSpecifiedDocumentContextParameter\b[^>]*>\s*<(?:\w+:)?ID)(?:\s[^>]*)?>)([^<]*)/
const PARAMETER = /<(\w+:)?GuidelineSpecifiedDocumentContextParameter\b.*?<\/\1GuidelineSpecifiedDocumentContextParameter>/s
const DIVIDERS = { comment: "<!-- -->", instruction: "<?a b?>", "comment-cdata": "<!-- --><![CDATA[]]>" }

/**
 * @param identifiers those with rules, for each root element
 * @param seed an invoice that the reference accepts with an identifier
 */
export const identifierVariants = (identifiers: ReadonlyMap<string, ReadonlySet<string>>, seed: (root: string, id: string) => string): CorpusItem[] =>
  [...identifiers].flatMap(([root, set]) => {
    const ids = [...set].sort()
    return ids.flatMap((id) => {
      const xml = seed(root, id)
      const values: Record<string, string> = {
        plain: id,
        cdata: `<![CDATA[${id}]]>`,
        "cdata-part": `<![CDATA[${id.slice(0, 9)}]]>${id.slice(9)}`,
        "cdata-more": `<![CDATA[${id}]]>#other`,
        "blank-before": ` ${id}`,
        "blank-after": `${id}\n`,
        more: `${id}#other`,
      }
      for (const [name, d] of Object.entries(DIVIDERS)) {
        values[`${name}-first`] = d + id
        values[`${name}-last`] = id + d
        values[`${name}-inside`] = id.slice(0, 9) + d + id.slice(9)
        values[`${name}-more`] = `${id}${d}#other`
        values[`${name}-before-more`] = `other#${d}${id}`
        // Where another identifier ends, for example EN 16931 in that of BASIC.
        for (const [i, start] of ids.entries()) if (start !== id && id.startsWith(start)) values[`${name}-after-${i}`] = start + d + id.slice(start.length)
      }
      const files = Object.entries(values).map(([name, value]) => [name, xml.replace(FIELD, (_, tag: string) => tag + value)] as const)
      const named = xml.replace(FIELD, (_, tag: string) => tag + id)
      const two = ids.flatMap((other, i) => (other === id ? [] : [[`with-${i}`, named.replace(PARAMETER, (p) => p + p.replace(id, other))] as const])).filter(([, x]) => x !== named)
      return [...files, ...two].map(([name, content]) => ({ name: `identifiers/${root}/${id}/${name}`, origin: "identifiers" as const, bytes: new TextEncoder().encode(content) }))
    })
  })
