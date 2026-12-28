/** The paths from the folder that all of them are in: `2026/a.xml` instead of `/home/name/invoices/2026/a.xml`. */
export const fromCommonFolder = (paths: ReadonlyArray<string>): ReadonlyArray<string> => {
  let common = paths[0] ?? ""
  for (const path of paths) while (!path.startsWith(common)) common = common.slice(0, -1)
  const folder = /^.*[\\/]/s.exec(common)?.[0] ?? ""
  return paths.map((path) => path.slice(folder.length))
}
