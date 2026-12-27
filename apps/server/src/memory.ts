// The memory limit of the container, or of the service that systemd runs. When it is reached, Linux ends a
// process, and as long as the memory of that one is not free, another: whichever still asks for some, for example
// because Docker starts the health check, the largest one left goes, which can be the server. So pool.ts
// ends a worker before that.
import { readFileSync } from "node:fs"

const read = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}

/**
 * Tells whether a limit is almost reached, or undefined if the system has none that we can read. Not with
 * `process.constrainedMemory()`: that also counts limits at which Linux only slows processes down or asks them
 * for memory back (`memory.high`, `--memory-reservation`).
 * @param root For tests: where /proc and /sys are.
 */
export const watchMemory = (root = ""): (() => boolean) | undefined => {
  const own = read(`${root}/proc/self/cgroup`) ?? ""
  /** Our group and those above it, which can have a limit too, for all in them together. */
  const groups = (line: RegExp, mount: string, limit: string, used: string, files: RegExp) => {
    const parts = (line.exec(own)?.[1] ?? "").split("/").filter(Boolean)
    // Without any part last: in a container, its own group is often mounted there, whatever the path says
    return [...parts.map((_, i) => `/${parts.slice(0, parts.length - i).join("/")}`), ""]
      .map((group) => root + mount + group)
      .map((dir) => ({ limit: `${dir}/${limit}`, used: `${dir}/${used}`, stat: `${dir}/memory.stat`, files }))
      .filter((group) => read(group.limit) !== undefined)
  }
  const all = [
    ...groups(/^0::(.*)$/m, "/sys/fs/cgroup", "memory.max", "memory.current", /^(?:in)?active_file (\d+)/gm),
    // cgroup v1
    ...groups(/^\d+:(?:[^:]*,)?memory(?:,[^:]*)?:(.*)$/m, "/sys/fs/cgroup/memory", "memory.limit_in_bytes", "memory.usage_in_bytes", /^total_(?:in)?active_file (\d+)/gm),
  ]
  if (!all.length) return undefined

  return () =>
    all.some(({ limit, used, stat, files }) => {
      // Each time, as `docker update` can change it. "max" if there is none.
      const max = Number.parseInt(read(limit) ?? "", 10)
      // A sixteenth is as much as the workers can take between two looks, and while the memory of one is being freed
      const most = max - max / 16
      const now = Number(read(used) ?? 0)
      if (!(now > most)) return false
      // Linux takes the memory for files it has read back by itself before it ends a process
      const cached = [...(read(stat) ?? "").matchAll(files)].reduce((sum, [, bytes]) => sum + Number(bytes), 0)
      return now - cached > most
    })
}

/** The memory of a process in pages, or 0 if it has ended. */
export const sizeOf = (pid: number | undefined): number => {
  try {
    return Number(readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1])
  } catch {
    return 0
  }
}
