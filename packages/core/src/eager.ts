// Loads all parts up front, for entries whose synchronous functions cannot wait for them.
import * as lazy from "./lazy.ts"
import * as libxml2 from "./libxml2.ts"
import * as schematron from "./schematron/compile.ts"
import * as xml from "./xml.ts"
import * as xpath from "./xpath.ts"

lazy.xmlParser.set(xml)
lazy.fontoxpath.set(xpath)
lazy.libxml2.set(libxml2)
lazy.schematron.set(schematron)
