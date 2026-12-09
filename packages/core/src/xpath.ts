// Single import point for the vendored, decimal-patched fontoxpath build (see scripts/vendor-fontoxpath.mjs).
import fontoxpath from "../vendor/fontoxpath.js"

export const {
  evaluateXPath,
  evaluateXPathToBoolean,
  evaluateXPathToNodes,
  evaluateXPathToString,
  evaluateXPathToStrings,
  registerXQueryModule,
  registerCustomXPathFunction,
} = fontoxpath
