// The header is the title bar, so it leaves room for the window buttons, which the system draws. CSS has their place as
// env(titlebar-area-*), but it moves by a few pixels while the window is resized, and the tabs would shake with it.
// All sizes here are independent of the zoom, like the buttons.

/** As TITLE_BAR in the main process. */
const HEIGHT = 44
/** To the right end of the green button, with some space: they start at 16, see trafficLightPosition. */
const MAC_BUTTONS = 80
const SETTLED_MS = 150

interface Overlay extends EventTarget {
  readonly visible: boolean
  readonly getTitlebarAreaRect: () => { readonly x: number; readonly width: number }
}

export const followWindowButtons = () => {
  let left = 0
  let right = 0
  const apply = () => {
    const zoom = window.api.zoom()
    const { style } = document.documentElement
    style.setProperty("--window-buttons-left", `${left / zoom}px`)
    style.setProperty("--window-buttons-right", `${right / zoom}px`)
    style.setProperty("--title-bar-height", `${HEIGHT / zoom}px`)
  }

  if (window.api.isMac) {
    left = MAC_BUTTONS
    window.api.onFullScreen((full) => {
      left = full ? 0 : MAC_BUTTONS
      apply()
    })
  } else {
    // Their width depends on the system and its theme, and some Linux desktops have them on the left.
    const overlay = (navigator as Navigator & { readonly windowControlsOverlay?: Overlay }).windowControlsOverlay
    const measure = () => {
      const { x, width } = overlay!.getTitlebarAreaRect()
      const zoom = window.api.zoom()
      left = overlay!.visible ? x * zoom : 0
      right = overlay!.visible ? Math.max(0, window.innerWidth - x - width) * zoom : 0
      apply()
    }
    if (overlay) {
      let timer: ReturnType<typeof setTimeout> | undefined
      overlay.addEventListener("geometrychange", () => {
        clearTimeout(timer)
        timer = setTimeout(measure, SETTLED_MS)
      })
      measure()
    }
  }
  apply()
  window.addEventListener("resize", apply) // also comes when the zoom changes
}
