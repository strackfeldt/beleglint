import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared"
import { appName, repoUrl } from "./shared"

export function baseOptions(): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          <img src="/icon.svg" width={28} height={28} alt="" />
          {appName}
        </>
      ),
    },
    links: [
      { text: "Docs", url: "/docs", active: "nested-url" },
      { text: "Rules", url: "/rules", active: "nested-url" },
      { text: "npm", url: "https://www.npmjs.com/package/beleglint", external: true },
    ],
    githubUrl: repoUrl,
  }
}
