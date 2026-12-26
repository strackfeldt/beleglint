// Functions of a Schematron file, and those that have a native implementation (see functions.ts).
import { inParts } from "../fast/text.ts"
import type { UserFunction } from "../fast/xpath.ts"

export interface CompiledFunctions {
  /** Prefix → (unique) namespace URI for every function namespace. */
  readonly namespaces: Readonly<Record<string, string>>
  /** Prefix → module URI, passed to fontoxpath as `moduleImports`. */
  readonly moduleImports: Readonly<Record<string, string>>
  /** Names of functions that run natively instead of being interpreted. */
  readonly native: ReadonlyArray<string>
  /** By `{namespace}local`; native ones as in NATIVE. */
  readonly definitions?: ReadonlyMap<string, UserFunction | NativeFunction>
  /** Make the functions known to fontoxpath (once). */
  readonly register?: () => void
}

export interface NativeFunction {
  /** Fingerprint of the upstream xsl:function element this replaces. */
  readonly fingerprints: ReadonlyArray<string>
  readonly params: ReadonlyArray<string>
  readonly returns: string
  /** A schema variable the function uses. */
  readonly global: string
  readonly call: (arg: string, global: string, matches: (input: string, pattern: string) => boolean) => boolean
}

// Keyed by "{namespace-uri}local-name" of the upstream (not remapped) namespace.
export const NATIVE: Readonly<Record<string, NativeFunction>> = {
  // XRechnung: IBAN check digits (ISO 13616 mod 97 over a ~30-digit integer).
  "{xrechnung}checkIBAN": {
    fingerprints: ["20c91810" /* XRechnung Schematron 2.6.0 */],
    params: ["xs:string"],
    returns: "xs:boolean",
    global: "XR-IBAN-REGEX",
    call: (iban, regex, matches) => {
      // normalize-space(replace($iban, '([\s])', ''))  — XPath \s is [ \t\n\r]
      const normalized = inParts(iban, (part) => part.split(/[ \t\n\r]+/).join(""))
      if (!matches(normalized, regex)) return false
      const rearranged = normalized.slice(4) + normalized.slice(0, 2).toUpperCase() + normalized.slice(2, 4)
      let digits = ""
      for (const ch of rearranged) {
        const cp = ch.codePointAt(0)!
        digits += String(cp > 64 ? cp - 55 : cp - 48)
      }
      if (!/^-?\d+$/.test(digits)) return false
      return BigInt(digits) % 97n === 1n
    },
  },
}

export const nativeFunction = (key: string): NativeFunction => NATIVE[key]!
