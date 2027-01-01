// Passes files on to another page of the site, in memory: nothing about them is in the URL or in storage.

export type Target = "checker" | "viewer" | "correction"

let waiting: { readonly target: Target; readonly files: ReadonlyArray<File | FileSystemEntry> } | undefined

export const handOver = (target: Target, files: ReadonlyArray<File | FileSystemEntry>) => void (waiting = { target, files })

export const takeOver = (target: Target) => {
  const found = waiting?.target === target ? waiting : undefined
  // Not at once: in development React runs effects twice, and the second run needs the files, too.
  setTimeout(() => {
    if (waiting === found) waiting = undefined
  })
  return found?.files
}
