// The metadata of a hybrid invoice (XMP): PDF/A label, Factur-X properties and the description of
// those properties that PDF/A asks for.
import type { ProfileInfo } from "./profile.ts"

export interface Description {
  readonly title?: string | undefined
  readonly author?: string | undefined
  readonly subject?: string | undefined
  readonly keywords?: string | undefined
  readonly creator?: string | undefined
  readonly producer?: string | undefined
  readonly created?: string | undefined
  readonly modified: string
}

// Characters that XML cannot hold are dropped.
const escape = (s: string) => s.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)

const PROPERTIES = [
  ["DocumentFileName", "The name of the embedded XML document"],
  ["DocumentType", "The type of the hybrid document in capital letters, e.g. INVOICE or ORDER"],
  ["Version", "The actual version of the standard applying to the embedded XML document"],
  ["ConformanceLevel", "The conformance level of the embedded XML document"],
]

export const writeXmp = (d: Description, { profile, fileName, version }: ProfileInfo, pdfa: boolean): string => {
  const simple = (name: string, value: string | undefined) => (value ? `\n      <${name}>${escape(value)}</${name}>` : "")
  const list = (name: string, kind: "Alt" | "Seq", value: string | undefined) =>
    value ? `\n      <${name}><rdf:${kind}><rdf:li${kind === "Alt" ? ' xml:lang="x-default"' : ""}>${escape(value)}</rdf:li></rdf:${kind}></${name}>` : ""
  const block = (namespaces: string, content: string) => (content ? `\n    <rdf:Description rdf:about="" ${namespaces}>${content}\n    </rdf:Description>` : "")
  return `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${pdfa ? block('xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"', simple("pdfaid:part", "3") + simple("pdfaid:conformance", "B")) : ""}${block(
    'xmlns:dc="http://purl.org/dc/elements/1.1/"',
    `${list("dc:title", "Alt", d.title)}${list("dc:creator", "Seq", d.author)}${list("dc:description", "Alt", d.subject)}`,
  )}${block('xmlns:pdf="http://ns.adobe.com/pdf/1.3/"', simple("pdf:Producer", d.producer) + simple("pdf:Keywords", d.keywords))}${block(
    'xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    simple("xmp:CreatorTool", d.creator) + simple("xmp:CreateDate", d.created) + simple("xmp:ModifyDate", d.modified) + simple("xmp:MetadataDate", d.modified),
  )}
    <rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
      <pdfaExtension:schemas>
        <rdf:Bag>
          <rdf:li rdf:parseType="Resource">
            <pdfaSchema:schema>Factur-X PDFA Extension Schema</pdfaSchema:schema>
            <pdfaSchema:namespaceURI>urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#</pdfaSchema:namespaceURI>
            <pdfaSchema:prefix>fx</pdfaSchema:prefix>
            <pdfaSchema:property>
              <rdf:Seq>${PROPERTIES.map(
                ([name, description]) => `
                <rdf:li rdf:parseType="Resource">
                  <pdfaProperty:name>${name}</pdfaProperty:name>
                  <pdfaProperty:valueType>Text</pdfaProperty:valueType>
                  <pdfaProperty:category>external</pdfaProperty:category>
                  <pdfaProperty:description>${description}</pdfaProperty:description>
                </rdf:li>`,
              ).join("")}
              </rdf:Seq>
            </pdfaSchema:property>
          </rdf:li>
        </rdf:Bag>
      </pdfaExtension:schemas>
    </rdf:Description>
    <rdf:Description rdf:about="" xmlns:fx="urn:factur-x:pdfa:CrossIndustryDocument:invoice:1p0#">
      <fx:DocumentType>INVOICE</fx:DocumentType>
      <fx:DocumentFileName>${fileName}</fx:DocumentFileName>
      <fx:Version>${version}</fx:Version>
      <fx:ConformanceLevel>${profile}</fx:ConformanceLevel>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
}
