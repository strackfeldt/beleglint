import Image from "next/image"

/** A screenshot of the desktop app from public/app, in the theme of the page. */
export function AppShot({ id, locale, alt, sizes, className = "" }: { id: string; locale: string; alt: string; sizes: string; className?: string }) {
  return (["light", "dark"] as const).map((theme) => (
    <Image key={theme} src={`/app/${id}-${locale}-${theme}.webp`} alt={alt} width={2400} height={1500} sizes={sizes} className={`h-auto w-full ${className} ${theme === "light" ? "dark:hidden" : "hidden dark:block"}`} />
  ))
}
