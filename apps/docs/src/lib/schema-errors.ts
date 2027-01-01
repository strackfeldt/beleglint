// What the XML Schema errors mean and how to fix the invoice, in plain words. See schema-error-kinds.ts.
import type { Localized } from "./i18n.ts"
import { schemaErrorKinds, type SchemaErrorKind } from "./schema-error-kinds.ts"

export interface SchemaError extends SchemaErrorKind {
  why: Localized
  fix: Localized
  /** What can be wrong, each with an example in scripts/rule-examples.ts, in the same order. */
  causes: ReadonlyArray<Localized>
  /** The message of beleglint, and those of validators in Java in the two languages that they often have. */
  messages: { beleglint: string; java: Localized }
}

const texts: Record<string, Omit<SchemaError, keyof SchemaErrorKind>> = {
  "cvc-complex-type.2.4.a": {
    why: {
      en: "The elements of an e-invoice have fixed names and a fixed order. At this point, the file has an element that cannot be there.",
      de: "Die Elemente einer E-Rechnung haben feste Namen und eine feste Reihenfolge. An dieser Stelle steht eines, das hier nicht stehen darf.",
    },
    fix: {
      en: "The message first names the element that is in the way, then those that could be there instead. The named element is often correct, and a required one before it is missing. Otherwise it is in the wrong order, there too often, or unknown in this format.",
      de: "Die Meldung nennt zuerst das Element, das stört, und dann die, die dort stehen könnten. Oft ist das genannte Element richtig, und davor fehlt ein Pflichtelement. Sonst steht es an der falschen Stelle, kommt zu oft vor oder ist in diesem Format unbekannt.",
    },
    causes: [
      { en: "A required element before it is missing", de: "Davor fehlt ein Pflichtelement" },
      { en: "The order is wrong", de: "Die Reihenfolge ist falsch" },
      { en: "The element is there too often", de: "Das Element kommt zu oft vor" },
      { en: "The element does not exist in this format", de: "Das Element gibt es in diesem Format nicht" },
    ],
    messages: {
      beleglint: "Element '…ApplicableHeaderTradeSettlement': This element is not expected. Expected is ( …ApplicableHeaderTradeDelivery ).",
      java: {
        en: "cvc-complex-type.2.4.a: Invalid content was found starting with element '…ApplicableHeaderTradeSettlement'. One of '…ApplicableHeaderTradeDelivery' is expected.",
        de: "cvc-complex-type.2.4.a: Ungültiger Content wurde beginnend mit Element '…ApplicableHeaderTradeSettlement' gefunden. '…ApplicableHeaderTradeDelivery' wird erwartet.",
      },
    },
  },
  "cvc-complex-type.2.4.b": {
    why: {
      en: "The element in the message is incomplete: something that it must contain is missing at its end.",
      de: "Das Element in der Meldung ist unvollständig: An seinem Ende fehlt etwas, das es enthalten muss.",
    },
    fix: {
      en: "Add the missing element. The message names it as expected; if it names several, one of them comes next, but not all are required. If the invoice does not need the incomplete element at all, and it is not required, remove it completely.",
      de: "Ergänze das fehlende Element. Die Meldung nennt es als erwartet; nennt sie mehrere, kommt eines davon als Nächstes, aber nicht alle sind Pflicht. Braucht die Rechnung das unvollständige Element gar nicht und ist es keine Pflicht, entferne es ganz.",
    },
    causes: [
      { en: "The element is empty", de: "Das Element ist leer" },
      { en: "The last part is missing", de: "Der letzte Teil fehlt" },
    ],
    messages: {
      beleglint: "Element '…Price': Missing child element(s). Expected is ( …PriceAmount ).",
      java: {
        en: "cvc-complex-type.2.4.b: The content of element 'cac:Price' is not complete. One of '…PriceAmount' is expected.",
        de: "cvc-complex-type.2.4.b: Content des Elements 'cac:Price' ist nicht vollständig. '…PriceAmount' wird erwartet.",
      },
    },
  },
  "cvc-datatype-valid.1.2.1": {
    why: {
      en: "Dates, numbers and yes/no values have a fixed format in the file, whatever they look like on paper. This value does not follow it.",
      de: "Datum, Zahlen und Ja/Nein-Werte haben in der Datei ein festes Format, egal wie sie auf dem Papier aussehen. Dieser Wert hält sich nicht daran.",
    },
    fix: {
      en: "Write amounts with a point and without thousands separators (1000.00), dates in UBL as 2026-12-01, and yes/no values as true or false. An element must not be empty: enter a value, or leave out the whole element if it is optional. An element with a value cannot contain other elements.",
      de: "Schreib Beträge mit Punkt und ohne Tausendertrennzeichen (1000.00), ein Datum in UBL als 2026-12-01 und Ja/Nein-Werte als true oder false. Ein Element darf nicht leer sein: Gib einen Wert an oder lass das ganze Element weg, wenn es freiwillig ist. Ein Element mit einem Wert darf keine anderen Elemente enthalten.",
    },
    causes: [
      { en: "A number in German format", de: "Eine Zahl in deutscher Schreibweise" },
      { en: "A date in German format", de: "Ein Datum in deutscher Schreibweise" },
      { en: "An empty element", de: "Ein leeres Element" },
      { en: "A word instead of true or false", de: "Ein Wort statt true oder false" },
    ],
    messages: {
      beleglint: "Element '…IssueDate': '01.12.2026' is not a valid value of the atomic type 'xs:date'.",
      java: {
        en: "cvc-datatype-valid.1.2.1: '01.12.2026' is not a valid value for 'date'.",
        de: "cvc-datatype-valid.1.2.1: '01.12.2026' ist kein gültiger Wert für 'date'.",
      },
    },
  },
  "cvc-complex-type.4": {
    why: {
      en: "Some values need an addition that says how to read them, such as the currency of an amount. It is an attribute, so it goes into the opening tag, and here it is missing.",
      de: "Manche Werte brauchen eine Zusatzangabe, die sagt, wie sie zu lesen sind, etwa die Währung eines Betrags. Sie steht als Attribut im öffnenden Tag und fehlt hier.",
    },
    fix: {
      en: 'Add the attribute that the message names. In UBL, every amount needs its currency, for example currencyID="EUR", and every embedded file its type, for example mimeCode="application/pdf".',
      de: 'Ergänze das Attribut, das die Meldung nennt. In UBL braucht jeder Betrag seine Währung, zum Beispiel currencyID="EUR", und jede eingebettete Datei ihren Typ, zum Beispiel mimeCode="application/pdf".',
    },
    causes: [
      { en: "An amount without a currency", de: "Ein Betrag ohne Währung" },
      { en: "An embedded file without its type", de: "Eine eingebettete Datei ohne Typ" },
    ],
    messages: {
      beleglint: "Element '…PayableAmount': The attribute 'currencyID' is required but missing.",
      java: {
        en: "cvc-complex-type.4: Attribute 'currencyID' must appear on element 'cbc:PayableAmount'.",
        de: "cvc-complex-type.4: Attribut 'currencyID' muss in Element 'cbc:PayableAmount' vorkommen.",
      },
    },
  },
  "cvc-complex-type.3.2.2": {
    why: {
      en: "An opening tag has an attribute that does not exist for this element. Often its name is misspelled, or it comes from the other invoice format.",
      de: "Ein öffnendes Tag hat ein Attribut, das es bei diesem Element nicht gibt. Oft ist der Name falsch geschrieben, oder es stammt aus dem anderen Rechnungsformat.",
    },
    fix: {
      en: "Remove the attribute that the message names, or correct its name. Upper and lower case matter: currencyID is right, currencyId is not.",
      de: "Entferne das Attribut, das die Meldung nennt, oder korrigiere seinen Namen. Groß- und Kleinschreibung zählen: currencyID ist richtig, currencyId nicht.",
    },
    causes: [
      { en: "An attribute from the other format", de: "Ein Attribut aus dem anderen Format" },
      { en: "An attribute with the wrong name", de: "Ein Attribut mit falschem Namen" },
    ],
    messages: {
      beleglint: "Element '…IssueDate', attribute 'format': The attribute 'format' is not allowed.",
      java: {
        en: "cvc-complex-type.3.2.2: Attribute 'format' is not allowed to appear in element 'cbc:IssueDate'.",
        de: "cvc-complex-type.3.2.2: Attribut 'format' darf nicht in Element 'cbc:IssueDate' vorkommen.",
      },
    },
  },
  "cvc-complex-type.2.3": {
    why: {
      en: "Some elements only group others and have no value of their own. Here, a value is directly in such an element.",
      de: "Manche Elemente fassen nur andere zusammen und haben selbst keinen Wert. Hier steht ein Wert direkt in einem solchen Element.",
    },
    fix: {
      en: "Put the value into the element that belongs in between. Often a second message about the same line names it. If the text is there by accident, remove it.",
      de: "Setz den Wert in das Element, das dazwischen gehört. Oft nennt es eine zweite Meldung zur selben Zeile. Steht der Text nur aus Versehen dort, entferne ihn.",
    },
    causes: [
      { en: "A date without its inner element", de: "Ein Datum ohne das innere Element" },
      { en: "A code without its inner element", de: "Ein Code ohne das innere Element" },
    ],
    messages: {
      beleglint: "Element '…IssueDateTime': Character content other than whitespace is not allowed because the content type is 'element-only'.",
      java: {
        en: "cvc-complex-type.2.3: Element 'ram:IssueDateTime' cannot have character [children], because the type's content type is element-only.",
        de: "cvc-complex-type.2.3: Element 'ram:IssueDateTime' darf keine Zeichen [untergeordnete Elemente] haben, da der Contenttyp des Typs 'element-only' ist.",
      },
    },
  },
  "cvc-elt.1.a": {
    why: {
      en: "The first element says what kind of document the file is. The validator does not know this one, so it cannot check anything else.",
      de: "Das erste Element sagt, was für ein Dokument die Datei ist. Dieses kennt der Validator nicht und kann deshalb auch den Rest nicht prüfen.",
    },
    fix: {
      en: "Check that the file is an invoice and not, for example, an order. If you chose the rules yourself, check that they are for its format: UBL invoices, UBL credit notes and CII each start with another element. If that is right, compare the first element and its address after xmlns with the example, which shows a UBL invoice. They must match exactly, including upper and lower case.",
      de: "Prüf, ob die Datei eine Rechnung ist und nicht zum Beispiel eine Bestellung. Hast du die Regeln selbst ausgewählt, prüf, ob sie zum Format passen: UBL-Rechnungen, UBL-Gutschriften und CII beginnen jeweils mit einem anderen Element. Passt das, vergleich das erste Element und seine Adresse hinter xmlns mit dem Beispiel, das eine UBL-Rechnung zeigt. Beide müssen genau stimmen, auch in der Groß- und Kleinschreibung.",
    },
    causes: [{ en: "The address of the format is wrong", de: "Die Adresse des Formats ist falsch" }],
    messages: {
      beleglint: "Element '…Invoice': No matching global declaration available for the validation root.",
      java: {
        en: "cvc-elt.1.a: Cannot find the declaration of element 'Invoice'.",
        de: 'cvc-elt.1.a: Deklaration des Elements "Invoice" kann nicht gefunden werden.',
      },
    },
  },
}

export const schemaErrors: ReadonlyArray<SchemaError> = schemaErrorKinds.map((kind) => ({ ...kind, ...texts[kind.id]! }))
/** The kind of error that a code stands for, whatever its spelling. Several codes can stand for one. */
export const findSchemaError = (code: string) => schemaErrors.find((e) => [e.id, ...e.also].some((id) => id.toLowerCase() === code.toLowerCase()))
