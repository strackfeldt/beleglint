"use client"

import type { ReactNode } from "react"
import { FILE_INPUT } from "@/components/checker/file-input"
import { button } from "./styles"

/** Opens the file dialog of the checker on this page. */
export function CheckButton({ children }: { children: ReactNode }) {
  return (
    <button type="button" className={button.primary} onClick={() => document.getElementById(FILE_INPUT)?.click()}>
      {children}
    </button>
  )
}
