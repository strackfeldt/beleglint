/**
 * Most Markdown shares its URL with a page, selected by `Accept`. Vary has to be in the answer itself: for prepared
 * answers, Vercel replaces the one that proxy.ts sets.
 */
export const markdownHeaders = { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" }

export const markdown = (text: string) => new Response(text, { headers: markdownHeaders })

/** In both languages, like the page for people: the address often does not tell which one is meant. */
export const markdownNotFound = () =>
  new Response(
    `# 404: Page not found

This page does not exist. It may have been renamed.

- [All guides](/llms.txt)
- [All rules](/rules.md)
- [Sitemap](/sitemap.xml)
- [Home page](/)

## Seite nicht gefunden

Diese Seite gibt es nicht. Vielleicht wurde sie umbenannt.

- [Alle Anleitungen](/de/docs.md)
- [Alle Regeln](/de/rules.md)
- [Startseite](/de)
`,
    { status: 404, headers: markdownHeaders },
  )
