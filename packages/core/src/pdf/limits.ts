// How much memory and time a PDF may take. A few kilobytes can describe gigabytes or endless work, so
// everything that a PDF unpacks, describes or has read again is counted on the way. The limits are far above real invoices: the
// largest attachments that invoice portals and Peppol accept are around 100 MB for a whole message.

const MB = 1024 * 1024
/** What one compressed part may unpack to, after each of its filters. */
export const MAX_STREAM = 100 * MB
/** What all parts may unpack to together. */
export const MAX_UNPACKED = 200 * MB
/** Estimated size of the objects that are in memory at the same time. */
export const MAX_OBJECTS = 250 * MB
/** Objects and unpacked parts together, as both stay in memory. No real PDF has very much of both. */
const MAX_TOGETHER = 350 * MB
/**
 * Of those that are only looked at. The runtime may not free the last one before the next one is read. The largest
 * object of our 3,088 sample PDFs takes 0.7 MB. The worst files we know take up 520 MB in all with Node 22, and 660 MB with Node 24 and 26.
 */
const MAX_PASSING = 60 * MB
/**
 * Tags and attributes of the invoice, estimated by counting "<" and "=". A line usually has 50 to 100, and very
 * detailed ones 270, so 10,000 lines always fit. Validating an invoice of this size takes about 1 GB.
 */
export const MAX_MARKUP = 3_000_000

/** Bytes and values that reading may look at: a fixed amount, and more for each byte of the file and of what it unpacks to. Real PDFs need a small part of it. */
const VISITS = 100 * MB
const VISITS_PER_BYTE = 10
const VISITS_PER_UNPACKED_BYTE = 5
/**
 * But never more than this, as a small file can unpack to a lot of nothing. Counted so that a visit takes 35 ns at
 * most with Node 22 and 24, and 25 ns with 26, so the worst files take 10 to 14 seconds. A tagged PDF of 340,000
 * objects whose table is wrong needs nearly all of it.
 */
const MAX_VISITS = 400_000_000
/** Filters of one part. Real PDFs have one or two. */
export const MAX_FILTERS = 16
/** Attached files. */
export const MAX_FILES = 1000

/** What writing may unpack and compare in all, as it reads shared parts more than once. */
export const MAX_WORK = 1000 * MB

export class PdfLimitError extends Error {
  override readonly name = "PdfLimitError"
}

/** Counts for one document. Once a limit is reached, everything that follows fails, too. */
export class Budget {
  private unpackedBytes = 0
  /** Objects that stay in memory, and those that are only looked at. */
  private keptBytes = 0
  private passingBytes = 0
  private visits = 0
  /** Set when a limit was reached. Code that ignores damaged parts must look here at the end. */
  exceeded: PdfLimitError | undefined
  private readonly fileSize: number
  private readonly maxUnpacked: number
  private readonly visitsPerUnpacked: number

  constructor(fileSize: number, maxUnpacked = MAX_UNPACKED, visitsPerUnpacked = VISITS_PER_UNPACKED_BYTE) {
    this.visitsPerUnpacked = visitsPerUnpacked
    this.fileSize = fileSize
    this.maxUnpacked = maxUnpacked
  }

  /** Count `more` bytes of a part that then has `size` bytes. Call it before keeping them. */
  unpack(more: number, size: number) {
    this.unpackedBytes += more
    if (size > MAX_STREAM) this.stop(`one of its parts unpacks to more than ${MAX_STREAM / MB} MB`)
    if (this.unpackedBytes > this.maxUnpacked) this.stop(`it unpacks to more than ${this.maxUnpacked / MB} MB`)
    this.limitObjects()
  }

  /** Count an object of about this size, until `release`. */
  object(bytes: number) {
    this.passingBytes += bytes
    // Creating something takes longer than looking at it.
    this.visit(bytes / 8)
    this.limitObjects()
  }

  /** What is unpacked leaves less for objects, whichever comes first. Without objects it has only its own limits. */
  private limitObjects() {
    const objects = this.keptBytes + this.passingBytes
    if (this.passingBytes > MAX_PASSING || (objects > 0 && objects > Math.min(MAX_OBJECTS, MAX_TOGETHER - this.unpackedBytes))) this.stop("it has too many objects")
  }

  /** Whatever `read` counts stays in memory. */
  keep<T>(read: () => T): T {
    const before = this.passingBytes
    try {
      return read()
    } finally {
      this.keptBytes += this.passingBytes - before
      this.passingBytes = before
    }
  }

  /** The objects that were only looked at are no longer needed. */
  release() {
    this.passingBytes = 0
  }

  /**
   * Count bytes or values that were looked at. A file can have the same part read any number of times,
   * so every scan, copy and loop whose length the file decides has to be counted here.
   */
  visit(count: number) {
    this.visits += count
    if (this.visits > Math.min(MAX_VISITS, VISITS + VISITS_PER_BYTE * this.fileSize + this.visitsPerUnpacked * this.unpackedBytes)) this.stop("reading it takes too much work")
  }

  file(count: number) {
    if (count > MAX_FILES) this.stop(`it has more than ${MAX_FILES} attached files`)
  }

  filters(count: number) {
    if (count > MAX_FILTERS) this.stop(`one of its parts has more than ${MAX_FILTERS} filters`)
  }

  private stop(reason: string): never {
    this.exceeded ??= new PdfLimitError(`the PDF is too large: ${reason}`)
    throw this.exceeded
  }
}
