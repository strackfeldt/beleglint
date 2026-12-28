import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./app"
import { followWindowButtons } from "./lib/title-bar"
import "./index.css"

// The preset switches by class; follow the system.
const dark = matchMedia("(prefers-color-scheme: dark)")
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches)
applyTheme()
dark.addEventListener("change", applyTheme)

followWindowButtons()

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
