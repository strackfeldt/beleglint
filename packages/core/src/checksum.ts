/** Tells whether a file is still the same. */
export const checksum = (bytes: Uint8Array): number => {
  const { buffer, byteOffset } = bytes.byteOffset % 4 === 0 ? bytes : new Uint8Array(bytes)
  const words = new Int32Array(buffer, byteOffset, bytes.length >> 2)
  let h = bytes.length
  let i = 0
  // Several words at a time: this runs over half a megabyte before the engine has optimised it.
  for (; i + 8 <= words.length; i += 8)
    h =
      (Math.imul(h ^ (h >>> 15), 0x9e3779b1) +
        Math.imul(words[i]!, 0x85ebca77) +
        Math.imul(words[i + 1]!, 0xc2b2ae3d) +
        Math.imul(words[i + 2]!, 0x27d4eb2f) +
        Math.imul(words[i + 3]!, 0x165667b1) +
        Math.imul(words[i + 4]!, 0x9e3779b9) +
        Math.imul(words[i + 5]!, 0xcc9e2d51) +
        Math.imul(words[i + 6]!, 0x1b873593) +
        Math.imul(words[i + 7]!, 0x38495ab5)) |
      0
  for (i *= 4; i < bytes.length; i++) h = Math.imul(h ^ (h >>> 15) ^ bytes[i]!, 0x9e3779b1)
  return h >>> 0
}

/** Of a file and its path. */
export const checksumAt = (path: string, bytes: Uint8Array): number => (Math.imul(checksum(new TextEncoder().encode(path)), 0x9e3779b1) ^ checksum(bytes)) >>> 0
