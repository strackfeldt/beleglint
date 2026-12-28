// beleglint's two XPath engines vs. Saxon, the one in the KoSIT validator: many small expressions, each
// on many unusual values. The comparison of whole invoices only shows what some rule happens to do with
// a value; this shows whether the engines calculate, compare and take strings apart like the reference.
//
//   node --conditions=source src/expressions.ts [--all]
//
// An engine may say that it cannot evaluate something (the report is then incomplete, or the fast engine
// leaves it to the other one). It must never give another result than Saxon.
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseXmlDocument } from "slimdom"
import "../../core/src/eager.ts"
import { BAIL, begin, compileXPath, finish, texts } from "../../core/src/fast/xpath.ts"
import { parseDocument, treeOfDocument } from "../../core/src/fast/documents.ts"
import { evaluateXPathToStrings } from "../../core/src/xpath.ts"
import { namesOf } from "../../core/src/schematron/program.ts"
import { CACHE, KOSIT_VALIDATOR, validatorJar } from "./kosit.ts"

const TEXTS = [
  "", " ", "\t\n", "\u00a0", " \u00a0 ", "\u2003", "\ufeff", "\u0085", "\u2028", "\u3000", "\u180e", "\u200b", "a", "A b", " a  b\tc\n", "a\u00a0 b", "\u00a0a", "a\u00a0", "ab\u2003", "a\rb", "a\u2028b", "a\nb",
  "ß", "ŉ", "İ", "ı", "ŞŠ", "ﬁ", "é", "e\u0301", "Σς", "ǆ", "ᾳ", "𝟏𝟐", "٣", "１２", "😀", "a😀b", "😀😀", "\uff21", "\ue000", "\ufffd", "\u{10000}", "𐐨", "Ω", "_", "a_b", "a-b", "a.b", "$1", "\\", "Z", "[a]", "a|b", "a,b;c",
  "DE123456789", "DE 12", "04011000-12345-34", "info@example.com", "true", "false", " true ", "\u00a0true", "TRUE",
]
const NUMBERS = [
  "0", "-0", "+0", "00", "0.0", "1", "+1", "01", "1.", ".5", "-.5", "+.5", ".", "+", "-", "1e2", "1E2", "1e400", "1e-400", "INF", "-INF", "+INF", "NaN", "Infinity", "0x10", "1_000", "1,5", "1 2", " 1 ", "\t1\n", "\u00a01", "1\u00a0", "\u20031", "１", "٣",
  "0.1", "0.2", "0.3", "0.5", "1.5", "2.5", "-0.5", "-1.5", "-2.5", "0.005", "1.005", "2.675", "1.115", "1.0049999999999999", "0.1000000000000000055511151231257827", "19", "19.0", "19.00", "19.0000000000000001", "19.000000000000000000000001", "18.9999999999999999", "7",
  "100", "119.00", "3", "-3", "1000", "0.07", "0.0000001", "0.00000012345", "123456789012345", "1234567890123456", "12345678901234567", "9007199254740991", "9007199254740992", "9007199254740993", "9007199254740993.5", "-9007199254740993", "9223372036854775807", "9223372036854775808",
  "1000000000000000.00", "-999999999999881.01", "999999999999999.995", "99999999999999999999.99", "100000000000000000000", "123456789012345678901234567890", "0.123456789012345678901234567890", "1000000000000000000000000000000.5", "4.35", "1.10", "1.1", "33.333333333333333333", "0.000000000000000001", "-0.00", "-0.0", "-000", "9007199254740992.5", "1e23", "18446744073709551616", "73786976294838206464", "1.0384593717069655E34", "5e-324", "1.7976931348623157e308", "2.2250738585072014e-308", "4503599627370496.5", "1e21", "1e-7", "999999", "999999.5", "1000000", "12345678.9", "0.000001", "0.00000099", "1.0E6", "1e", "1.e1", ".e1", "1500000.25", "0.1e0",
]
const DATES = [
  "2026-01-01", "2026-12-31", "2025-12-31", "2024-02-29", "2026-02-29", "2026-02-30", "2026-1-1", "20260101", "2026-01-01Z", "2026-01-01+01:00", "2026-01-01-14:00", "2026-01-01+14:00", "2026-01-01+15:00", " 2026-01-01 ", "\u00a02026-01-01", "0000-01-01", "-0001-01-01", "0001-01-01", "10000-01-01", "12026-01-01", "2026-13-01", "2026-00-01", "2026-01-00", "2026-01-32", "2026-01-01T00:00:00", "2026-04-31", "1900-02-29", "2000-02-29",
]
const LISTS = [["1", "2.5", "3"], ["0.1", "0.2", "0.3"], ["19", "19.0000000000000001"], ["1000000000000000.01", "0.01", "-1000000000000000"], ["9007199254740993", "9007199254740992"], ["10", "9", "10.0"], ["a", "A", "a"], ["", "1"], ["\u00a0", " "], ["b", "a", "\uff21", "😀"], ["1e2", "100"], ["0.1", "0.1", "0.1", "0.1", "0.1", "0.1", "0.1", "0.1", "0.1", "0.1"], ["NaN", "1"], ["1", "x"], ["2026-01-01", "2025-12-31", "2026-01-01+01:00"], ["-0", "-0"], ["1e2", "INF"], []]

/** On one value, the content of `a`. */
const ONE = [
  "a", "string(a)", "normalize-space(a)", "string-length(normalize-space(a))", "normalize-space(a) != ''", "boolean(normalize-space(a))", "not(normalize-space(a))", "string-length(a)", "upper-case(a)", "lower-case(a)", "upper-case(normalize-space(a)) = normalize-space(a)",
  "a = ''", "a = ' '", "boolean(string(a))", "substring(a, 1, 1)", "substring(a, 2)", "substring(a, 2, 1)", "substring(a, 0, 3)", "substring(a, 0, 0)", "substring(a, -5, 2)", "substring(a, 2, -1)", "substring(a, -42, 1 div 0e0)", "substring(a, 0 div 0e0)", "substring(a, 1 div 0e0)", "substring(a, -1 div 0e0)", "substring(a, 1.5, 1.5)", "substring(a, string-length(a) - 1)", "starts-with(a, 'a')", "ends-with(a, 'b')", "contains(a, ' ')", "contains(' a b 1 19 ', concat(' ', a, ' '))", "contains(' a b 1 19 ', concat(' ', normalize-space(a), ' '))",
  "substring-before(a, 'b')", "substring-after(a, 'a')", "substring-after(a, '')", "substring-before(a, '')", "string-join(tokenize(a, ' '), '|')", "string-join(tokenize(a, '\\s'), '|')", "string-join(tokenize(normalize-space(a), '\\s+'), '|')", "string-join(tokenize(a, '-'), '|')", "string-join(tokenize(a, '[,;]'), '|')", "string-join(tokenize(a, '\\|'), '|')", "count(tokenize(a, '\\.'))", "string-join(tokenize(a, '\\d'), '|')", "string-join(tokenize(a, '\\W'), '|')", "string-join(tokenize(a, '.'), '|')",
  "matches(a, '^\\s*$')", "matches(a, '\\S')", "matches(a, '^\\s')", "matches(a, '^\\d+$')", "matches(a, '^[0-9]+$')", "matches(a, '\\D')", "matches(a, '^\\w+$')", "matches(a, '\\W')", "matches(a, '^[\\w]+$')", "matches(a, '^.$')", "matches(a, '^..$')", "matches(a, 'a.b')", "matches(a, '^[A-Z]')", "matches(a, '^[^a]')", "matches(a, '^[^\\s]+$')", "matches(a, '^(\\+|-)?[0-9]+(\\.[0-9]+)?$')", "matches(a, '^[A-Z]{2}[0-9]+$')", "matches(a, 'a$')", "matches(a, '^a')", "matches(a, '[\\s]')", "matches(a, '\\p{L}')", "matches(a, '\\i\\c*')", "matches(a, '[&#xA0;]')", "matches(a, '^[^&#x1F600;]*$')",
  "replace(a, '\\s', '')", "replace(a, '([\\s])', '')", "replace(a, '\\d', '#')", "replace(a, '\\D', '')", "replace(a, '\\w', '#')", "replace(a, '\\W', '')", "replace(a, '.', '#')", "replace(a, '[^A-Za-z0-9]', '')", "replace(a, '(a)', '[$1]')", "replace(a, 'a', '\\$')", "replace(a, '^\\s+|\\s+$', '')", "translate(a, 'abc', 'AB')", "translate(a, ' ', '')", "translate(a, '&#x1F600;', 'x')", "translate(a, '&#xA0;', ' ')",
  "string-join(string-to-codepoints(a) ! string(.), ' ')", "codepoints-to-string(string-to-codepoints(a))", "codepoints-to-string(reverse(string-to-codepoints(a)))", "encode-for-uri(a)", "compare(a, 'a')", "compare(a, '&#xFF21;')", "a &lt; 'a'", "a >= '&#xFF21;'", "a = ('a', 'b', 'Z')", "distinct-values((string(a), 'a', 'Z'))",
  "a castable as xs:decimal", "a castable as xs:integer", "a castable as xs:double", "a castable as xs:date", "a castable as xs:boolean", "string(a) castable as xs:decimal", "string(a) castable as xs:date", "xs:decimal(a)", "xs:decimal(string(a))", "string(xs:decimal(a))", "xs:integer(a)", "xs:double(a)", "xs:float(a)", "xs:float(a) * 3", "xs:float(a) = 0.1", "xs:double(xs:float(a))", "xs:float(a) + xs:decimal('0.1')", "xs:boolean(a)", "number(a)", "string(number(a))", "xs:date(a)", "string(xs:date(a))", "a cast as xs:decimal",
  "a > 0", "a = 0", "a = 0.0", "a &lt; 0.0", "0.0 &lt; a", "a >= 0.0", "0 >= a", "a = 0e0", "a = -0e0", "a &lt; -0e0", "a >= -0e0", "-0e0 &lt; a", "a = number(a)", "number(a) = a", "a != number(a)", "a &lt; number(a)", "number(a) >= a", "number(a) = 0", "a = round(number(a) * 0.001)", "a = xs:decimal('0.10')", "a != 0", "a &lt;= 100", "a = 19", "a = 19.0", "a + 1", "a * 1", "a - 0.1", "-a", "+a", "a div 3", "a * 0.1", "a div 0", "a mod 7", "a idiv 2",
  "xs:decimal(a) > 0", "xs:decimal(a) = 19", "xs:decimal(a) = a", "xs:decimal(a) &lt; 19", "xs:decimal(a) >= 19", "xs:decimal(a) + 0.01", "xs:decimal(a) - 0.1", "xs:decimal(a) * 100", "xs:decimal(a) * 1.19", "xs:decimal(a) * xs:decimal(a)", "xs:decimal(a) div 100", "xs:decimal(a) div 3", "3 div xs:decimal(a)", "xs:decimal(a) div 7 * 7", "0.1 div (if (a = 0) then 1 else xs:decimal(a))", "(if (a > 19) then 30 else xs:decimal(a)) div 70", "0.1 div (if (a > 19) then 30 else 30.0)", "xs:decimal(30) div xs:decimal(a)", "xs:decimal(a - 1) &lt; 19", "xs:decimal(a - 1) = 18", "xs:decimal(a + 0.1) - a", "abs(xs:decimal(a - 19.1)) &lt; 0.2", "xs:decimal(a) div 7 * 7 = xs:decimal(a)", "-xs:decimal(a)", "xs:decimal(a) mod 1", "xs:decimal(a) mod 0.3", "xs:decimal(a) idiv 3", "xs:decimal(a) * 100 idiv 1", "boolean(xs:decimal(a))",
  "round(xs:decimal(a))", "round(xs:decimal(a) * 100) div 100", "round(xs:decimal(a) * 10 * 10) div 100", "round(xs:decimal(a), 2)", "round-half-to-even(xs:decimal(a), 2)", "round-half-to-even(xs:decimal(a))", "floor(xs:decimal(a))", "ceiling(xs:decimal(a))", "abs(xs:decimal(a))", "abs(a)", "round(a)", "round(a * 100) div 100", "round(xs:decimal(number(a)) * 100) div 100", "round(number(a), 2)", "floor(a)", "ceiling(a)", "abs(xs:decimal(a) - 19) &lt;= 0.01", "xs:integer(xs:decimal(a))", "xs:double(xs:decimal(a))", "xs:decimal(xs:double(a))", "xs:decimal(xs:double(a)) = xs:decimal(a)", "xs:integer(a) mod 97", "xs:integer(a) + 1", "xs:integer(a) * 3", "xs:integer(a) div 4",
  "xs:decimal(a) = (7, 19, 0)", "xs:decimal(a) = xs:double(a)", "xs:double(a) = xs:decimal(a)", "xs:decimal(a) &lt; xs:double('19')", "string-length(substring-after(a, '.')) &lt;= 2", "string-length(substring-after(string(xs:decimal(a)), '.'))", "concat(xs:decimal(a), '')", "concat(a, '&#xA0;', a)", "format-number(xs:decimal(a), '0.00')", "distinct-values((xs:decimal(a), 19, 7))",
  "format-integer(xs:integer(a), '00')", "format-integer(xs:integer(a), '1')", "xs:dateTime(concat(a, 'T00:00:00')) = xs:dateTime('2026-01-01T00:00:00')", "xs:gMonthDay(substring(a, 5))", "xs:hexBinary(a) = xs:hexBinary('AB')", "string(xs:hexBinary(a))", "xs:nonNegativeInteger(a)", "xs:long(a)", "xs:date(a) > xs:date('2026-01-01')", "xs:date(a) = xs:date('2026-01-01')", "xs:date(a) &lt;= xs:date('2026-01-01')", "year-from-date(xs:date(a))", "a &lt; '2026-01-01'", "xs:date(a) + xs:dayTimeDuration('P1D')", "days-from-duration(xs:date(a) - xs:date('2025-12-31'))",
  "if (a) then 1 else 2", "exists(a[. != ''])", "a[normalize-space()] = a", "count(a[. = 19])", "a/text()", "exists(a/text())", "a[string-length(.) = 1]", "for $x in a return upper-case($x)", "some $x in ('a', 'b') satisfies $x = a", "every $x in tokenize(a, ' ') satisfies $x != ''", "name(a)", "deep-equal(a, a)", "xs:string(a) = string(a)", "xs:decimal(a) eq 19", "string(a) eq 'a'", "string(a) lt 'b'",
  "tokenize(a, ' ')", "tokenize(a, '\\s')", "tokenize(normalize-space(a), ' ')", "(a, a)", "(a, '')", "a[2]", "string-to-codepoints(a)", "matches(a, '^\\p{Lu}')", "matches(a, '\\P{L}')", "matches(a, '^[\\d\\s]+$')", "matches(a, '[^\\d]')", "matches(a, '^[\\D]+$')", "matches(a, '^\\I')", "matches(a, '\\C')", "matches(a, '^\\d{4}-\\d{2}-\\d{2}$')", "matches(a, '^\\s*(\\d{4})(1[0-2]|0[1-9]){1}(3[01]|[12][0-9]|0[1-9]){1}\\s*$')",
  "replace(a, '(a)', '$01')", "replace(a, '(a)(b)', '$02')", "replace(a, '(.)', '$10$1')", "replace(a, '(.)(.)', '$2$1$3$0')", "replace(a, 'a', '$0$0')",
  "xs:integer(xs:double(a))", "xs:integer(xs:float(a))", "xs:decimal(xs:float(a))", "xs:long(xs:double(a))", "xs:integer(a) = xs:float(a)", "xs:float(a) = xs:integer(a)", "xs:integer(a) &lt; xs:float(a)", "xs:integer(a) > xs:float(a)", "xs:decimal(a) = xs:float(a)", "xs:decimal(a) &lt; xs:float(a)", "xs:double(a) = xs:float(a)", "count(distinct-values((xs:float(a), xs:decimal(a))))", "count(distinct-values((xs:float(a), xs:integer(a))))", "count(distinct-values((xs:double(a), xs:decimal(a))))", "deep-equal(xs:integer(a), xs:float(a))",
  "xs:date(concat('2026-01-01', a))", "string(a) castable as xs:dateTime", "string(a) castable as xs:time", "string(a) castable as xs:gYearMonth", "xs:dateTime(a) - xs:dateTime('2026-01-01T00:00:00Z')", "xs:dateTime(a) = xs:dateTime('2026-01-01T00:00:00Z')", "xs:dateTime(a) > xs:dateTime('2026-01-01T00:00:00Z')", "xs:time(a) > xs:time('00:00:00Z')", "xs:time(a) - xs:time('00:00:00Z')", "xs:time(a) = xs:time('00:00:00Z')", "xs:dateTime(a) > xs:dateTime('2026-01-01T00:00:01Z')", "xs:dateTime(a) >= xs:dateTime('2026-01-01T00:00:01Z')", "index-of(a, 19)", "index-of(a, string(a))", "index-of((19, 7, 19.0, 1e0), xs:decimal(a))",
]
/** On two values. */
const TWO = [
  "a = b", "a != b", "a &lt; b", "string(a) = string(b)", "xs:decimal(a) = xs:decimal(b)", "xs:decimal(a) != xs:decimal(b)", "xs:decimal(a) &lt; xs:decimal(b)", "xs:decimal(a) >= xs:decimal(b)", "xs:decimal(a) = b", "xs:decimal(a) + xs:decimal(b)", "xs:decimal(a) - xs:decimal(b)", "xs:decimal(a) * xs:decimal(b)", "xs:decimal(a) div xs:decimal(b)", "xs:decimal(a) mod xs:decimal(b)", "a + b", "a - b", "a * b", "a div b",
  "xs:decimal(a) + xs:decimal(b) - xs:decimal(b) = xs:decimal(a)", "round((xs:decimal(a) * xs:decimal(b)) * 100) div 100", "round(xs:decimal(a) * xs:decimal(b) div 100 * 100) div 100", "abs(xs:decimal(a) - xs:decimal(b)) &lt; 0.02", "max((xs:decimal(a), xs:decimal(b)))", "min((xs:decimal(a), xs:decimal(b)))", "sum((xs:decimal(a), xs:decimal(b)))", "avg((xs:decimal(a), xs:decimal(b)))", "xs:decimal(a) div xs:decimal(b) * xs:decimal(b) = xs:decimal(a)", "xs:double(a) + xs:double(b)", "xs:decimal(a) + xs:double(b)", "count(distinct-values((xs:decimal(a), xs:decimal(b))))", "string(xs:decimal(a) div xs:decimal(b))", "xs:integer(a) div xs:integer(b)", "xs:integer(a) div xs:decimal(b)", "xs:decimal(a) div xs:integer(b)", "xs:decimal(xs:integer(a)) div xs:integer(b)", "xs:integer(a) idiv xs:integer(b)", "xs:decimal(a) idiv xs:decimal(b)", "xs:float(a) idiv xs:float(b)", "xs:integer(a) idiv xs:float(b)", "xs:float(a) idiv xs:decimal(b)", "xs:double(a) idiv xs:double(b)", "xs:float(a) idiv xs:double(b)", "xs:float(a) mod xs:float(b)", "xs:float(a) div xs:float(b)", "sum((xs:decimal(a), xs:decimal(b), 0e0))", "sum((xs:decimal(a), 0e0, xs:decimal(b)))", "avg((xs:decimal(a), xs:decimal(b), 0e0))", "sum((xs:decimal(a), xs:float(b)))", "sum((xs:float(a), xs:decimal(b), 1e0))", "avg((xs:float(a), xs:decimal(b)))", "avg((xs:integer(a), xs:integer(b)))", "sum((a, xs:decimal(b)))", "sum((xs:decimal(a), b))", "max((xs:decimal(a), xs:float(b)))", "min((xs:decimal(a), xs:double(b), 0.1))", "max((a, xs:decimal(b)))", "string(max((xs:integer(a), xs:decimal(b))))",
]
/** On the elements `v`, of which there may be none. */
const MANY = [
  "sum(v)", "sum(v/xs:decimal(.))", "sum(v) = sum(v/xs:decimal(.))", "v = sum(v)", "v = round(sum(v) * 10 * 10) div 100", "v[1] = round(sum(v[1]) * 10 * 10) div 100", "v[1] &lt; sum(v[1])", "xs:decimal(sum(v))", "round(sum(v/xs:decimal(.)) * 100) div 100", "round(xs:decimal(sum(v)) * xs:decimal(100)) div xs:decimal(100)", "round((xs:decimal(sum(v)) * 100)) div 100", "round(xs:decimal(sum(v)) * 1)", "avg(v/xs:decimal(.))", "avg(v)", "max(v)", "min(v)", "max(v/xs:decimal(.))", "min(v/xs:decimal(.))", "max(v/string(.))", "min(v/string(.))", "max(v/xs:date(.))", "min(v/xs:date(.))", "sum((1, 0.5, 2e0))", "sum((0.1, 0.2, 0e0))", "sum((0.1, 0.2, 0e0)) = 0.3", "sum((v/xs:decimal(.), 0e0))", "avg((v/xs:decimal(.), 0e0))", "sum((v/xs:decimal(.), xs:float('0.1')))", "1 div 10000000000000000000", "1 idiv xs:float('0.1')", "max((v/xs:decimal(.), 1e0))", "count(distinct-values(v))", "string-join(distinct-values(v), '|')", "count(distinct-values(v/xs:decimal(.)))", "count(distinct-values(v/normalize-space(.)))", "v = 19", "v = v[2]", "v != v", "not(v &lt; 10)", "string-join(v, '|')", "string-join(sort(v/string(.)), '|')", "every $x in v satisfies xs:decimal($x) > 0", "some $x in v satisfies $x = '10'", "count(('a', 'b')[some $x in ('a', 'c') satisfies .[1] = $x])", "count(v/string(.)[some $x in ('a', '1') satisfies tokenize(., ' ')[1] = $x])", "count(v[every $x in ('a', 'a') satisfies tokenize(., ' ')[1] = $x])", "for $x in v return xs:decimal($x) * 2", "sum(for $x in v return xs:decimal($x) * 0.1)", "index-of(v/string(.), 'a')", "count(v[. = preceding-sibling::v])", "string-join(v ! normalize-space(.), '|')", "sum(v/number(.))", "v[1] = v[last()]", "deep-equal(v[1], v[2])", "index-of(v, 1)", "index-of(v, '1')", "index-of(v/xs:decimal(.), 1)", "index-of(v, v[1])", "distinct-values(v)", "distinct-values(v/xs:decimal(.))", "v", "v/string(.)", "sort(v/xs:decimal(.))", "reverse(v)", "v[position() > 1]", "tokenize(string-join(v, ' '), ' ')",
]
/** Searches among many elements `l`, again for each `k`. After some of them, the fast engine sorts the elements by their value. */
const SEARCHES = [
  "for $k in k/xs:decimal(.) return count(l[xs:decimal(p) = $k])", "for $k in k/xs:decimal(.) return l[c = 'S' and xs:decimal(p) = $k]/@n/string(.)", "for $k in k/xs:decimal(.) return sum(l[c = 'S' and $k = xs:decimal(p)]/xs:decimal(v))",
  "for $k in k/xs:decimal(.) return exists(l[c = 'S'][xs:decimal(p) = $k][v])", "for $k in k/xs:decimal(.) return exists(l[xs:decimal(p) = $k][xs:decimal(v) > 1])", "for $k in k/xs:decimal(.) return l[p/xs:decimal(.) = $k][c = 'S']/v/string(.)",
  "for $k in k/xs:decimal(.) return count(l/p[xs:decimal(.) = $k])", "for $k in k/xs:decimal(.) return l[xs:decimal(p) = $k]/following-sibling::l[1]/@n/string(.)", "for $k in k/string(.) return l[p = $k]/@n/string(.)", "for $k in k/string(.) return count(l[c = 'S' and normalize-space(p) = $k])",
  "for $k in k/normalize-space(.) return count(l[normalize-space(p) = $k][2])", "for $k in k/string(.) return l[p = $k][1]/@n/string(.)", "for $k in k/string(.) return l[p = $k][last()]/@n/string(.)", "for $k in k/string(.) return l[position() > 3][p = $k]/@n/string(.)",
  "for $k in k/string(.), $c in ('S', 'Z') return count(l[c = $c and p = $k])", "for $c in 'S', $n in normalize-space(x), $k in k/xs:decimal(.) return sum(l[c = 'S' and xs:decimal(p) = $k and normalize-space(c) = $c and normalize-space(x) = $n]/xs:decimal(v[1]))", "for $c in ('S', 'Z'), $k in k/xs:decimal(.) return count(l[xs:decimal(p) = $k and c = $c])", "for $c in k[3], $k in k/string(.) return l[p = $k and p = $c]/@n/string(.)", "for $k in k/string(.) return sum(l[p = $k]/xs:decimal(v[2]))", "every $k in k/xs:decimal(.) satisfies l[xs:decimal(p) = $k]", "some $k in k/xs:decimal(.) satisfies not(l[c = 'S' and xs:decimal(p) = $k])", "for $k in k/xs:decimal(.) return count(l[c = 'S' or xs:decimal(p) = $k])",
  "for $k in k/string(.) return count(l[@n = $k])", "for $k in k/string(.) return count(l[(p, c) = $k])", "k/sum(for $k in string(.) return sum(../l[p = $k]/xs:decimal(@n)))", "k/count(for $k in xs:decimal(.) return ../l[c = 'S' and xs:decimal(p) = $k]/v)", "for $k in k/xs:decimal(.) return count(.//l[xs:decimal(p) = $k])",
  "for $k in k/xs:decimal(.) return l[xs:decimal(p) = $k][c = 'S']/@n/string(.)", "for $k in k/xs:decimal(.) return count(l[xs:decimal(p) = $k]/..)", "for $k in k/xs:decimal(.) return l[xs:decimal(p) = $k]/preceding-sibling::l/@n/string(.)",
  "g/sum(for $k in ../k/xs:decimal(.) return sum(l[c = 'S' and xs:decimal(p) = $k]/xs:decimal(v)))", "g/sum(for $k in ../k/string(.) return count(../g/l[p = $k]))",
  // The same sum again and again: for all `k`, for those with one value, or for each place.
  "k/sum(../l[c = 'S']/xs:decimal(v))", "k/sum(for $k in xs:decimal(.) return sum(../l[c = 'S'][xs:decimal(p) = $k]/xs:decimal(v)))", "for $k in k/xs:decimal(.) return sum(g/v/sum(../l[xs:decimal(p) = $k]/xs:decimal(v)))", "g/l/sum(../l[c = 'Z']/xs:decimal(v))", "k/sum(../l/xs:decimal(p))",
]
/** The same from an element next to them: only this way does the fast engine sort them by what is looked for. */
const FROM_BESIDE = SEARCHES.filter((e) => e.includes(" in k/")).map((e) => `k[1]/(${e.replace(" in k/", " in ../k/").replace(/(?<=[ (])l(?=[[/])/g, "../l").replace(".//l", "..//l")})`)
/** What the elements hold by turns, and what is looked for: more than what the fast engine still searches one by one. */
const row = (n: number, rate: string, category = n % 3 ? "S" : "Z") => `<l n="${n}"><c>${category}</c>${rate}<v>${n % 7}.${n}</v></l>`
const rows = (rates: ReadonlyArray<string>) => Array.from({ length: 48 }, (_, n) => row(n, `<p>${rates[n % rates.length]}</p>`)).join("")
const wanted = (values: ReadonlyArray<string>) => Array.from({ length: 16 }, (_, i) => `<k>${values[i % values.length]}</k>`).join("")
const RATES = ["19", "7", "0", "19.00", " 7 ", "-0", "5.5", "19.0000000000000001", "019", "+7"]
const LOOKUPS = [
  rows(RATES) + wanted(RATES),
  rows(["19", "7", "S", "Z"]) + wanted(["7", "S", "19", "x", ""]),
  rows(["19", "9007199254740993", "9007199254740992"]) + wanted(["9007199254740993", "9007199254740992", "19"]),
  rows(["19", "7"]) + wanted(["19", "7", "3", "99999999999999999999.99"]),
  rows(["19", "7"]) + wanted(["19", "7", "3", "x"]),
  rows(["19", "7"]) + row(48, "") + row(49, "<p/>", "Z") + wanted(["19", "7", "3"]),
  rows(["19", "7"]) + row(48, "<p>x</p>", "Z") + wanted(["19", "7", "3"]),
  rows(["19", "7"]) + row(48, "<p>x</p>", "S") + wanted(["19", "7", "3"]),
  rows(["19", "7"]) + row(48, "<p>19</p><p>7</p>", "Z") + wanted(["19", "7", "3"]),
  rows(["19", "7"]) + row(48, "<p>19</p><v>x</v>") + wanted(["19", "7", "3"]),
  rows(["19", "7"]) + row(48, "<p>19</p><p>7</p><p>19.0</p>") + row(49, "<p>7</p><p>19</p>") + wanted(["19", "7", "3"]),
  rows(["19", "7"]) + row(48, "<p>19</p><p>x</p>") + wanted(["19", "7", "3"]),
  row(1, "<p>19</p>") + wanted(["19", "7"]),
  `<g>${rows(["19", "7"])}</g><g>${rows(["7", "3", "19"])}</g><g>${row(1, "<p>19</p>")}</g>` + wanted(["19", "7", "3"]),
]

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/[\r\n\t\u0085\u2028]/g, (c) => `&#${c.charCodeAt(0)};`)
const unescape = (s: string) => s.replace(/&#x([0-9A-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16))).replace(/&lt;/g, "<")
/** Digits, letters and times that engines know from some version of Unicode or some precision on. */
const NEWER = ["2\u{10D40}261222", "\u{10D40}", "\u{1E950}", "\uA9F0", "\u{11F50}", "20261222", "ΣΣ", "ΑΣ Σ", "ß", "İ", "ı", "ŉ", "ǆ", "ǅ", "ა", "Ა", "ꭰ", "Ꭰ", "\u0282", "\uA7C5", "§", "¶", "\u2308", "\u037F", "\u{1F1E6}", "_:x", "a-b.c", "a b", " ", "  ", "ab ab", "1e23", "9223372036854775808", "-9223372036854775808", "16777217", "16777217.5", "1.8e19", "2026-01-01T01:00:00.0001+01:00", "2026-01-01T00:00:00.5Z", "2026-01-01T00:00:00.579Z", "2026-01-01T00:00:00.999999999Z", "2026-01-01T00:00:01Z", "2026-01-01T00:00:00.001Z", "00:00:00.999999999Z", "00:00:00.999Z", "00:00:00.000001Z", "2026-01-01T00:00:00.1234567891Z", "2026-01-01T00:00:00+14:01", "2026-01-01T00:00:00+14:00", "2026-01-01T00:00:00Z", "+14:01", "+14:59", "-14:59", "+15:00", "+13:60", "00:00:00.0001Z", "10:00:00+14:30", "2026-01+14:30"]
const values = [...new Set([...TEXTS, ...NUMBERS, ...DATES, ...NEWER])]
const PAIRS = ["0.1", "0.2", "0.30", "1", "-1", "3", "7", "19", "19.0000000000000001", "19.00", "100", "0.005", "1.005", "9007199254740993", "9007199254740992", "1000000000000000.00", "-999999999999881.01", "119.00", "99999999999999999999.99", "0.000000000000000001", "123456789012345678901234567890", "0", "33.333333333333333333", "1e2", "10000000000000000000", "9223372036854775807", "9223372036854775808", "-9223372036854775809", "30", "1000", "0.9", "16777217", "\u00a01", "a", "a\u00a0", ""]

interface Group {
  readonly id: string
  readonly expressions: ReadonlyArray<string>
  readonly cases: ReadonlyArray<string>
}
const GROUPS: ReadonlyArray<Group> = [
  { id: "one", expressions: ONE, cases: values.map((v) => `<a>${escape(v)}</a>`) },
  { id: "two", expressions: TWO, cases: PAIRS.flatMap((a) => PAIRS.map((b) => `<a>${escape(a)}</a><b>${escape(b)}</b>`)) },
  { id: "many", expressions: MANY, cases: LISTS.map((l) => l.map((v) => `<v>${escape(v)}</v>`).join("")) },
  { id: "searches", expressions: [...SEARCHES, ...FROM_BESIDE].map((e) => e.replace(/</g, "&lt;")), cases: LOOKUPS },
]

const ERROR = "\u241bERROR"
const DIR = join(CACHE, "expressions")
mkdirSync(DIR, { recursive: true })
const XS = `xmlns:xs="http://www.w3.org/2001/XMLSchema"`

/** Every item with its length, so that one with a space is not like two, and none is not like an empty one. */
const encode = (items: ReadonlyArray<string>) => `${items.length}${items.map((s) => `:${[...s].map((c) => c.codePointAt(0)).join(" ")}`).join("")}`
const decode = (s: string) => JSON.stringify(s.split(":").slice(1).map((i) => (i === "" ? "" : String.fromCodePoint(...i.split(" ").map(Number)))))

const reference = async (): Promise<Map<string, string>> => {
  writeFileSync(join(DIR, "cases.xml"), `<all>${GROUPS.map((g) => `<${g.id}>${g.cases.map((c) => `<c>${c}</c>`).join("")}</${g.id}>`).join("")}</all>`)
  writeFileSync(
    join(DIR, "expressions.xsl"),
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:err="http://www.w3.org/2005/xqt-errors" ${XS} exclude-result-prefixes="#all">
<xsl:template match="/"><r>${GROUPS.map(
      (g) => `<xsl:for-each select="/all/${g.id}/c"><xsl:variable name="i" select="position() - 1"/>${g.expressions
        .map((e, k) => `<v k="${g.id} ${k} {$i}"><xsl:try><xsl:value-of select="let $r := (${e.replace(/"/g, "&quot;")}) ! string(.) return string-join((string(count($r)), $r ! (':' || string-join(string-to-codepoints(.) ! string(.), ' '))), '')"/><xsl:catch><xsl:attribute name="e" select="$err:code"/></xsl:catch></xsl:try></v>`)
        .join("")}</xsl:for-each>`,
    ).join("")}</r></xsl:template></xsl:stylesheet>`,
  )
  const jar = await validatorJar()
  const java = process.env.JAVA ?? (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java")
  execFileSync(java, ["-Duser.timezone=UTC", "-cp", jar, "net.sf.saxon.Transform", `-s:${join(DIR, "cases.xml")}`, `-xsl:${join(DIR, "expressions.xsl")}`, `-o:${join(DIR, "out.xml")}`], { stdio: ["ignore", "ignore", "inherit"] })
  const out = new Map<string, string>()
  for (const v of parseXmlDocument(readFileSync(join(DIR, "out.xml"), "utf8")).documentElement!.children) {
    out.set(v.getAttribute("k")!, v.hasAttribute("e") ? ERROR : v.textContent!)
  }
  return out
}

const saxon = await reference()
const names = namesOf({ xs: "http://www.w3.org/2001/XMLSchema" })
interface Tally {
  same: number
  declined: number
  readonly wrong: Map<string, string[]>
}
const tally = (): Tally => ({ same: 0, declined: 0, wrong: new Map() })
const fast = tally()
const slow = tally()
let uncompiled = 0
const note = (t: Tally, expression: string, detail: string) => t.wrong.set(expression, [...(t.wrong.get(expression) ?? []), detail])
const declinedBySlow = new Map<string, string[]>()

for (const g of GROUPS) {
  const docs = g.cases.map((c) => parseDocument(`<c>${c}</c>`))
  g.expressions.map(unescape).forEach((e, k) => {
    const compiled = compileXPath(e, names, () => undefined)
    const run = compiled && texts(compiled)
    if (!run) uncompiled++
    docs.forEach((doc, i) => {
      const want = saxon.get(`${g.id} ${k} ${i}`)!
      const show = (got: string) => `${g.cases[i]} → ${decode(got)}, Saxon ${want === ERROR ? "error" : decode(want)}`
      if (run) {
        begin(treeOfDocument(doc))
        try {
          const got = encode(run(1))
          if (got === want) fast.same++
          else note(fast, e, show(got))
        } catch (x) {
          if (x !== BAIL) throw x
          fast.declined++
        } finally {
          finish()
        }
      }
      let got: string
      try {
        got = encode(evaluateXPathToStrings(`(${e}) ! string(.)`, doc.documentElement as never, null, null, { namespaceResolver: (p) => (p === "xs" ? "http://www.w3.org/2001/XMLSchema" : null) }))
      } catch {
        slow.declined++
        if (want !== ERROR) declinedBySlow.set(e, [...(declinedBySlow.get(e) ?? []), g.cases[i]!])
        return
      }
      if (got === want) slow.same++
      else note(slow, e, show(got))
    })
  })
}

const limit = process.argv.includes("--all") ? Infinity : 4
for (const [name, t] of [["fast engine", fast], ["fontoxpath", slow]] as const) {
  const wrong = [...t.wrong.values()].reduce((n, l) => n + l.length, 0)
  console.log(`${name}: ${t.same} like Saxon, ${t.declined} declined, ${wrong} different`)
  for (const [e, l] of t.wrong) console.log(`  ${e}   (${l.length})\n${l.slice(0, limit).map((d) => `      ${d}`).join("\n")}`)
}
console.log(`fontoxpath declines what Saxon evaluates: ${[...declinedBySlow.values()].reduce((n, l) => n + l.length, 0)}`)
for (const [e, l] of declinedBySlow) console.log(`  ${e} (${l.length}): ${l.slice(0, limit).join(" ")}`)
console.log(`${uncompiled} expressions are not for the fast engine`)
process.exit(fast.wrong.size + slow.wrong.size ? 1 : 0)
