import { join, sep } from "node:path"

/** join() shortens link/../name to name, which is another file if "link" is a symbolic link. */
export const child = (dir: string, name: string) => {
  const parts = dir.split(sep === "/" ? "/" : /[\\/]/) // on Linux and macOS a name may contain "\\"
  return parts.includes("..") ? `${dir}${parts.at(-1) === "" ? "" : sep}${name}` : join(dir, name)
}
