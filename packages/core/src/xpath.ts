// Single import point for the vendored, patched fontoxpath build (see scripts/vendor-fontoxpath.mjs).
import fontoxpath, { useExact } from "#fontoxpath"
import { exact } from "./exact.ts"

useExact(exact)

export const {
  evaluateXPath,
  evaluateXPathToBoolean,
  evaluateXPathToNodes,
  evaluateXPathToString,
  evaluateXPathToStrings,
  registerXQueryModule,
  registerCustomXPathFunction,
} = fontoxpath
