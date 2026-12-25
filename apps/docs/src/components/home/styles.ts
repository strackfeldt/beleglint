const base =
  "inline-flex h-10 items-center justify-center rounded-full px-5 text-[15px] font-medium whitespace-nowrap transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-fd-ring focus-visible:ring-offset-2 focus-visible:ring-offset-fd-background"

export const button = {
  primary: `${base} bg-fd-primary text-fd-primary-foreground hover:bg-fd-primary/90`,
  secondary: `${base} border bg-fd-background hover:bg-fd-muted`,
}
export const link = "font-medium text-fd-primary underline-offset-4 hover:underline"
