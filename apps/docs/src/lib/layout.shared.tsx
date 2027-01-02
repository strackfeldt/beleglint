import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared"
import { localize, type Locale } from "./i18n"
import { appName, repoUrl } from "./shared"

export function baseOptions(locale: Locale): BaseLayoutProps {
  return {
    nav: {
      url: localize(locale, "/"),
      title: (
        <>
          <img src="/icon.svg" width={24} height={24} alt="" />
          {appName}
        </>
      ),
    },
    links: [
      { text: { en: "Checker", de: "Prüfen" }[locale], url: localize(locale, "/checker"), active: "url" },
      { text: { en: "Correct", de: "Korrigieren" }[locale], url: localize(locale, "/correct"), active: "url" },
      { text: "Viewer", url: localize(locale, "/viewer"), active: "url" },
      { text: "Desktop", url: localize(locale, "/desktop"), active: "url" },
      { text: { en: "Docs", de: "Doku" }[locale], url: localize(locale, "/docs"), active: "nested-url" },
      { text: { en: "Rules", de: "Regeln" }[locale], url: localize(locale, "/rules"), active: "nested-url" },
      {
        type: "icon",
        text: "npm",
        label: "npm",
        url: "https://www.npmjs.com/package/beleglint",
        external: true,
        icon: (
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
            <path d="M1.763 0C.786 0 0 .786 0 1.763v20.474C0 23.214.786 24 1.763 24h20.474c.977 0 1.763-.786 1.763-1.763V1.763C24 .786 23.214 0 22.237 0zM5.13 5.323l13.837.019-.009 13.836h-3.464l.01-10.382h-3.456L12.04 19.17H5.113z" />
          </svg>
        ),
      },
    ],
    githubUrl: repoUrl,
  }
}
