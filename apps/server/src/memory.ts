// The memory limit of the container, or of the service that systemd runs. When it is reached, Linux ends a
// process, and as long as the memory of that one is not free, another: whichever still asks for some, for example
// because Docker starts the health check, the largest one left goes, which can be the server. So pool.ts
// ends a worker before that.
import { readFileSync } from "node:fs"
import { totalmem } from "node:os"

const read = (file: string): string | undefined => {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}

/**
 * Tells whether a limit is almost reached, or undefined if there is none. Not with `process.constrainedMemory()`:
 * that also counts limits at which Linux only slows processes down or asks them for memory back (`memory.high`,
 * `--memory-reservation`).
 * @param root For tests: where /proc and /sys are.
 */
export const watchMemory = (root = ""): (() => boolean) | undefined => {
  const mount = `${root}/sys/fs/cgroup`
  const groups: Array<{ limit: number; used: string; stat: string }> = []
  const add = (dir: string, max: string, used: string) => {
    const limit = Number.parseInt(read(`${dir}/${max}`) ?? "", 10) // "max" if there is none
    if (limit > 0 && limit < totalmem()) groups.push({ limit, used: `${dir}/${used}`, stat: `${dir}/memory.stat` })
  }
  // The groups above ours can have a limit too, for all in them together
  let group = /^0::(.*)$/m.exec(read(`${root}/proc/self/cgroup`) ?? "")?.[1]?.replace(/\/$/, "")
  while (group !== undefined) {
    add(mount + group, "memory.max", "memory.current")
    group = group ? group.slice(0, group.lastIndexOf("/")) : undefined
  }
  // cgroup v1, as a container sees it
  add(`${mount}/memory`, "memory.limit_in_bytes", "memory.usage_in_bytes")
  if (!groups.length) return undefined

  return () =>
    groups.some(({ limit, used, stat }) => {
      // A sixteenth is as much as the workers can take between two looks, and while the memory of one is being freed
      const most = limit - limit / 16
      const now = Number(read(used) ?? 0)
      if (now <= most) return false
      // Linux takes the memory for files it has read back by itself before it ends a process
      const files = [...(read(stat) ?? "").matchAll(/^(?:in)?active_file (\d+)/gm)]
      return now - files.reduce((sum, [, bytes]) => sum + Number(bytes), 0) > most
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
