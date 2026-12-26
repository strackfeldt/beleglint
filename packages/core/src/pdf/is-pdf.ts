// Apart from extract.ts, which is only loaded for a PDF.
export const isPdf = (b: Uint8Array) => {
  // "%PDF-" may be preceded by up to 1 KB of junk.
  for (let i = b.indexOf(37); i >= 0 && i < 1020; i = b.indexOf(37, i + 1))
    if (b[i + 1] === 80 && b[i + 2] === 68 && b[i + 3] === 70 && b[i + 4] === 45) return true
  return false
}
