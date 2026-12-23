import Link from "next/link"

export default function NotFound() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">Seite nicht gefunden</h1>
      <p className="text-fd-muted-foreground">Diese Seite gibt es nicht. Vielleicht wurde sie umbenannt.</p>
      <Link href="/de" className="font-semibold text-fd-primary underline underline-offset-4">
        Zur Startseite
      </Link>
    </div>
  )
}
