import type { RuleIndex } from "./find-rules"
import type { Locale } from "./i18n"
import { asLine, renamedRules, retiredRules, rules, ruleSummary, shortTitle } from "./rules"
import { schemaErrorSummary, schemaText } from "./schema-error-page"
import { schemaErrors } from "./schema-errors"

/** Everything that has a page under /rules/, for findRules. */
export const ruleIndex = (locale: Locale): RuleIndex =>
  Object.fromEntries(
    [
      ["XSD", schemaText[locale].group] as const,
      ...schemaErrors.flatMap((e) => [[e.id, schemaErrorSummary(e, locale)] as const, ...e.also.map((code) => [code, undefined, e.id] as const)]),
      ...Object.entries(renamedRules).map(([id, now]) => [id, undefined, now] as const),
      ...retiredRules.map((id) => [id, asLine(shortTitle(id, locale)!)] as const),
      ...rules.map((r) => [r.id, ruleSummary(r, locale)] as const),
    ].map(([id, title, other]) => [id.toLowerCase(), title === undefined ? [other!] : [id, title]]),
  )
