// What is shown follows what is being typed. Kept apart from the view so that tests can run it.

interface Steps<Job, Result> {
  readonly draw: (job: Job) => Promise<Result>
  /** Makes it ready to be shown, but does not show it yet. */
  readonly load: (result: Result, job: Job) => Promise<void>
  readonly show: (result: Result) => void
}

/** Drawing begins after a pause in typing, but not later than after this long without one. */
const PAUSE_MS = 150
const NO_PAUSE_MS = 500
/** A result that a newer change has replaced is only shown if nothing else could be for this long, and only while someone is still typing. */
const BEHIND_MS = 1000
const TYPING_MS = 500

/** Does one job at a time, always the newest: what comes in between is skipped, and its result dropped. */
export const createLatest = <Job, Result>({ draw, load, show }: Steps<Job, Result>) => {
  let wanted: Job | undefined
  let count = 0
  /** Since when what is shown is out of date. */
  let behind: number | undefined
  let changed = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let isBusy = false
  let isClosed = false

  const run = async () => {
    if (isBusy) return
    isBusy = true
    while (wanted !== undefined && !isClosed) {
      const [job, id] = [wanted, count]
      wanted = undefined
      const isWorthIt = () => !isClosed && (id === count || (Date.now() - behind! >= BEHIND_MS && Date.now() - changed < TYPING_MS))
      const result = await draw(job)
      if (!isWorthIt()) continue
      await load(result, job)
      if (!isWorthIt()) continue
      show(result)
      behind = id === count ? undefined : Date.now()
    }
    isBusy = false
  }

  return {
    want: (job: Job) => {
      wanted = job
      count++
      changed = Date.now()
      behind ??= changed
      clearTimeout(timer)
      timer = setTimeout(() => void run(), Math.max(0, Math.min(PAUSE_MS, behind + NO_PAUSE_MS - changed)))
    },
    close: () => {
      isClosed = true
      clearTimeout(timer)
    },
  }
}
