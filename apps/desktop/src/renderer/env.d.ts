import type { Api } from "../shared/types"

declare global {
  interface Window {
    readonly api: Api
  }
}
