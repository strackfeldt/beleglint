"use client"

import type { ReactNode } from "react"
import { FILE_INPUT } from "@/components/checker/choose"
import { button } from "./styles"

/** Opens the file dialog of the checker on this page, or shows the checker while it is busy with many files. */
export function CheckButton({ children }: { children: ReactNode }) {
  return (
    <button type="button" className={button.primary} onClick={() => {
        const input = document.getElementById(FILE_INPUT)
        if (input) input.click()
        else document.getElementById("checker")?.scrollIntoView()
      }}>
      {children}
    </button>
  )
}
