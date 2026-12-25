// The visitor statistics do not need the parameters and the anchor of an address, and the privacy policy says
// that they do not get them.

export const pageAddress = (url: string) => url.replace(/[?#].*$/s, "")

/** Scripts on the page then also see only this much of where a visitor came from. */
export const shortenReferrer = (page: { readonly referrer: string }) => {
  const referrer = pageAddress(page.referrer)
  Object.defineProperty(page, "referrer", { configurable: true, get: () => referrer })
}
