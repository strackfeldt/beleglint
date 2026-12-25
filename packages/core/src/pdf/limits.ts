// How much a PDF may take up in memory. A few kilobytes can describe gigabytes, so everything that a
// PDF unpacks or describes is counted while it grows. The limits are far above real invoices: the
// largest attachments that invoice portals and Peppol accept are around 100 MB for a whole message.

const MB = 1024 * 1024
/** What one compressed part may unpack to, after each of its filters. */
export const MAX_STREAM = 100 * MB
/** What all parts may unpack to together. */
export const MAX_UNPACKED = 200 * MB
/** Estimated size of the objects in memory. */
export const MAX_OBJECTS = 300 * MB
/** Tags and attributes of the invoice, estimated. With 4 million, it has around 15,000 lines. */
export const MAX_MARKUP = 4_000_000

export class PdfLimitError extends Error {
  override readonly name = "PdfLimitError"
}

/** Counts for one document. Once a limit is reached, everything that follows fails, too. */
export class Budget {
  private unpackedBytes = 0
  private objectBytes = 0
  /** Set when a limit was reached. Code that ignores damaged parts must look here at the end. */
  exceeded: PdfLimitError | undefined
  private readonly maxUnpacked: number

  constructor(maxUnpacked = MAX_UNPACKED) {
    this.maxUnpacked = maxUnpacked
  }

  /** Count `more` bytes of a part that then has `size` bytes. Call it before keeping them. */
  unpack(more: number, size: number) {
    this.unpackedBytes += more
    if (size > MAX_STREAM) this.stop(`one of its parts unpacks to more than ${MAX_STREAM / MB} MB`)
    if (this.unpackedBytes > this.maxUnpacked) this.stop(`it unpacks to more than ${this.maxUnpacked / MB} MB`)
  }

  /** Count an object of about this size. */
  object(bytes: number) {
    this.objectBytes += bytes
    if (this.objectBytes > MAX_OBJECTS) this.stop("it has too many objects")
  }

  private stop(reason: string): never {
    this.exceeded ??= new PdfLimitError(`the PDF is too large: ${reason}`)
    throw this.exceeded
  }
}
