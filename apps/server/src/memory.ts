// The memory limit of the container, or of the service that systemd runs. When it is reached, Linux ends a
// process, and as long as the memory of that one is not free, another: whichever still asks for some, for example
// because Docker starts the health check, the largest one left goes, which can be the server. So pool.ts
// ends a worker before that.
import { readFileSync } from "node:fs"
import { totalmem } from "node:os"

/** Memory that Linux takes back by itself before it ends a process: files it has read. Only with cgroup v2. */
const cached = (): number => {
  try {
    const group = /^0::(.*)$/m.exec(readFileSync("/proc/self/cgroup", "utf8"))![1]!
    const stat = readFileSync(`/sys/fs/cgroup${group}/memory.stat`, "utf8")
    return Number(/^active_file (\d+)/m.exec(stat)![1]) + Number(/^inactive_file (\d+)/m.exec(stat)![1])
  } catch {
    return 0
  }
}

/** Tells whether the limit is almost reached, or undefined if there is none. */
export const watchMemory = (): (() => boolean) | undefined => {
  const limit = process.constrainedMemory()
  if (!limit || limit >= totalmem()) return undefined
  // As much as the workers can take between two looks, and while the memory of one is being freed
  const reserve = limit / 16
  return () => {
    const available = process.availableMemory()
    return available < reserve && available + cached() < reserve
  }
}

/** The memory of a process in pages, or 0 if it has ended. */
export const sizeOf = (pid: number | undefined): number => {
  try {
    return Number(readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1])
  } catch {
    return 0
  }
}
