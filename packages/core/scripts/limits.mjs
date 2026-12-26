// Documents over a limit, to be the first one that a build of the package ever sees: what then stops them is in a
// part that is only loaded on demand. check-package.mjs and the test of the Cloudflare Worker run each of them in a
// process or Worker of its own. That the limits are right is for the tests of the source to say.

const inside = (xml, more) => xml.replace(/<\/(\w+:)?Invoice>\s*$/, (end) => more + end)
/** The invoice in a PDF whose file has these filters. */
const pdf = (xml, filters = "") => `%PDF-1.7\n1 0 obj\n<< /Type /Filespec /F (xrechnung.xml) /EF << /F 2 0 R >> >>\nendobj\n2 0 obj\n<< ${filters}/Length ${new TextEncoder().encode(xml).length} >>\nstream\n${xml}\nendstream\nendobj\n`
const own = (rules) => ({ "own.sch": `<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2"><ns prefix="x" uri="urn:x"/><pattern>${rules}</pattern></schema>` })
const tooMany = (max) => `the invoice is too large: it has more than ${max} tags and attributes.`

/** Name: [what to validate, made from a valid UBL invoice; what must come out; options; rules of the user] */
export const limits = {
  tags: [(ubl) => inside(ubl, "<x/>".repeat(1_500_000)), tooMany("1,500,000")],
  // The fast parser leaves names like this to the full one.
  "tags, full parser": [(ubl) => inside(ubl, `<ä/>${"<x/>".repeat(5000)}`), tooMany("5,000"), { maxTags: 5000 }],
  "tags in a PDF": [(ubl) => pdf(inside(ubl, "<x/>".repeat(5000))), "the invoice is too large (xrechnung.xml): it has more than 5,000 tags and attributes.", { maxTags: 5000 }],
  "filters of a PDF": [(ubl) => pdf(ubl, `/Filter [${"/FlateDecode ".repeat(17)}] `), "could not read PDF: the PDF is too large: one of its parts has more than 16 filters"],
  depth: [(ubl) => inside(ubl, "<x>".repeat(256) + "</x>".repeat(256)), "XML limit exceeded: elements are nested more than 256 levels deep"],
  names: [(ubl) => inside(ubl, `<${"n".repeat(10_001)}/>`), "XML limit exceeded: a name or namespace has more than 10,000 characters"],
  "schema errors": [(ubl) => inside(ubl, "").replace(/<cac:InvoiceLine>[^]*<\/cac:InvoiceLine>/, "<cac:InvoiceLine/>".repeat(100_005)), "100000 findings, 5 omitted"],
  "a long schema error": [(ubl) => inside(ubl, `<${"n".repeat(9000)}/>`), "1 findings, 0 omitted, shortened"],
  findings: [
    (ubl) => inside(ubl, `<a xmlns="urn:x">${"<w/>".repeat(100_005)}<e/></a>`),
    "100000 findings, 6 omitted",
    { ruleSet: "own" },
    own('<rule context="x:w"><assert id="W" flag="warning" test="false()">w</assert></rule><rule context="x:e"><assert id="E" flag="fatal" test="false()">e</assert></rule>'),
  ],
  problems: [
    (ubl) => inside(ubl, `<a xmlns="urn:x">${"<w/>".repeat(10_005)}</a>`),
    "0 findings, 0 omitted, 10000 problems, 5 omitted",
    { ruleSet: "own" },
    own(`<rule context="x:w"><assert id="W" flag="warning" test="matches('a{', 'a{')">w</assert></rule>`),
  ],
}

/** What comes out, to be compared with `limits[name][1]`: a report, or the beginning of an error. */
export const outcome = async ({ createValidator, customRuleSet, InputError }, rules, name, ubl) => {
  const [make, expected, options, schematron] = limits[name]
  const validator = createValidator({ ...rules, ...(schematron ? { customRuleSets: [customRuleSet({ id: "own", syntax: "ubl-invoice", schematron })] } : {}) })
  try {
    const { findings, omittedFindings = 0, problems, omittedProblems = 0 } = await validator.validate(make(ubl), options)
    const shortened = findings.some((f) => f.message.length > 900 && f.message.length < 1200 && f.message.includes("…"))
    return `${findings.length} findings, ${omittedFindings} omitted${problems.length ? `, ${problems.length} problems, ${omittedProblems} omitted` : ""}${shortened ? ", shortened" : ""}`
  } catch (e) {
    return e instanceof InputError ? e.message.slice(0, expected.length) : `${e.name}: ${e.message}`
  }
}
