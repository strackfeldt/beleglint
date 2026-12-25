import type { Finding } from "beleglint"

const ORDER = { error: 0, warning: 1, information: 2 } as const

export const bySeverity = (a: Finding, b: Finding) => ORDER[a.severity] - ORDER[b.severity]
