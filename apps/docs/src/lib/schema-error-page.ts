// What the pages about XML Schema errors and their Markdown versions share. They have the sections of the rule pages.
import type { RuleExample } from "../../scripts/generate-rules"
import examples from "@/generated/schema-examples.json"
import { localize, type Locale } from "./i18n"
import { rulesText } from "./rules"
import { schemaErrors, type SchemaError } from "./schema-errors"

export const schemaText = {
  en: {
    group: "XML Schema errors",
    intro: "These mistakes are in the structure of the file, so the rules below cannot be checked before they are fixed. beleglint reports them as XSD; validators in Java use the codes.",
    consequence: "The invoice is invalid, and the recipient can reject it. Validators stop here and do not check the other rules, so check the invoice again after fixing it.",
    appliesTo: "all formats",
    place: "The report names the line in the file. It is the line of the element that the message starts with. What you have to change is there or just before it.",
    invoicingSoftware: "Such mistakes almost always come from the software that created the file, not from what was typed in. If you received the invoice, ask the sender to correct it.",
    official: "How validators word it",
    java: "Validators in Java, such as the KoSIT validator, in English and German:",
    also: "The same mistake can have these codes, too:",
  },
  de: {
    group: "XML-Schema-Fehler",
    intro: "Diese Fehler stecken im Aufbau der Datei. Erst wenn sie behoben sind, lassen sich die Regeln darunter prüfen. beleglint meldet sie als XSD, Validatoren in Java mit den Codes.",
    consequence: "Die Rechnung ist ungültig, und der Empfänger kann sie ablehnen. Validatoren brechen hier ab und prüfen die übrigen Regeln nicht. Prüf die Rechnung nach der Korrektur deshalb noch einmal.",
    appliesTo: "alle Formate",
    place: "Der Prüfbericht nennt die Zeile in der Datei. Es ist die Zeile des Elements, mit dem die Meldung beginnt. Was du ändern musst, steht dort oder kurz davor.",
    invoicingSoftware: "Solche Fehler kommen fast immer von der Software, die die Datei erstellt hat, und nicht von den eingegebenen Daten. Hast du die Rechnung bekommen, bitte den Absender um eine Korrektur.",
    official: "So melden es Validatoren",
    java: "Validatoren in Java, etwa der KoSIT-Validator, auf Englisch und Deutsch:",
    also: "Derselbe Fehler kann auch diese Codes haben:",
  },
}

export const schemaErrorTitle = (e: SchemaError, locale: Locale) => `${e.id}: ${e.title[locale]}`
export const schemaErrorSummary = (e: SchemaError, locale: Locale) => e.title[locale][0]!.toUpperCase() + e.title[locale].slice(1)
/** What can be wrong, with an example of each. */
export const schemaErrorCauses = (e: SchemaError, locale: Locale) =>
  (examples as Record<string, RuleExample[]>)[e.id]!.map((example, i) => ({ title: e.causes[i]![locale], ...example }))

const code = (lang: string, text: string) => `\`\`\`${lang}\n${text}\n\`\`\``

export const schemaErrorMarkdown = (e: SchemaError, locale: Locale) => {
  const [t, s] = [rulesText[locale], schemaText[locale]]
  return [
    `# ${schemaErrorTitle(e, locale)}`,
    e.why[locale],
    `## ${t.fix}`,
    e.fix[locale],
    s.invoicingSoftware,
    ...schemaErrorCauses(e, locale).flatMap((c) => [`### ${c.title}`, `${t.wrong} (${c.syntax}):`, code("xml", c.wrong), `${t.right} (${c.syntax}):`, code("xml", c.right)]),
    `## ${t.severity}`,
    `- **${t.severities.error}:** ${s.consequence} ${t.appliesTo} ${s.appliesTo}`,
    `[${t.reading}](${localize(locale, t.readingUrl.replace("#", ".md#"))})`,
    `## ${t.places}`,
    s.place,
    `## ${s.official}`,
    "beleglint:",
    `> ${e.messages.beleglint}`,
    s.java,
    `> ${e.messages.java.en}`,
    `> ${e.messages.java.de}`,
    ...(e.also.length ? [`${s.also} ${e.also.join(", ")}`] : []),
    `## ${t.related}`,
    schemaErrorList(locale, e),
  ].join("\n\n") + "\n"
}

/** All kinds of schema errors with links, for other Markdown pages. */
export const schemaErrorList = (locale: Locale, except?: SchemaError) =>
  schemaErrors.filter((e) => e !== except).map((e) => `- [${e.id}](${localize(locale, `/rules/${e.id}`)}.md): ${schemaErrorSummary(e, locale)}`).join("\n")
/** For the `ruleId` XSD, which stands for all of them. */
export const schemaErrorsMarkdown = (locale: Locale) => [`# XSD: ${schemaText[locale].group}`, schemaText[locale].intro, schemaErrorList(locale)].join("\n\n") + "\n"
