/** The address of a page without its parameters and anchor, which the visitor statistics do not need. */
export const pageAddress = (url: string) => url.replace(/[?#].*$/s, "")
