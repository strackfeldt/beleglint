// Passes files on to another page of the site, in memory: nothing about them is in the URL or in storage.

import type { ValidateOptions } from "beleglint"

export type Target = "checker" | "viewer" | "correction"

let waiting: { readonly target: Target; readonly files: ReadonlyArray<File | FileSystemEntry>; readonly rules?: ValidateOptions | undefined } | undefined

/** `rules`: what was chosen by hand, so that the other page does not come to another result. */
export const handOver = (target: Target, files: ReadonlyArray<File | FileSystemEntry>, rules?: ValidateOptions) => void (waiting = { target, files, rules })

export const takeOver = (target: Target) => {
  const found = waiting?.target === target ? waiting : undefined
  // Not at once: in development React runs effects twice, and the second run needs the files, too.
  setTimeout(() => {
    if (waiting === found) waiting = undefined
  })
  return found
}
