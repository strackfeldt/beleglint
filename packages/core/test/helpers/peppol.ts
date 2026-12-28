/** A file that beleglint takes for OpenPeppol's, with rules made up for the tests: theirs are not in this repository. */
export const rules = (version: string, extra = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!-- Last update: ${version}. -->
<schema xmlns="http://purl.oclc.org/dsdl/schematron" queryBinding="xslt2">
  <ns prefix="cbc" uri="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"/>
  <ns prefix="inv" uri="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>
  <pattern><rule context="/*"><assert id="PEPPOL-EN16931-R004" flag="fatal" test="cbc:ID != 'wrong'">Made up for the test.</assert></rule></pattern>${extra}
</schema>`
