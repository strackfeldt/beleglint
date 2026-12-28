import type { Source } from "@/components/batch/files"

/** The ID of the checker's file input, for buttons elsewhere on the page. */
export const FILE_INPUT = "invoice-file"

/** A button that opens the file dialog, for files or for a folder. */
export function Choose({ id, label, primary = false, folder = false, onChoose }: { id?: string; label: string; primary?: boolean; folder?: boolean; onChoose: (files: ReadonlyArray<Source>) => void }) {
  return (
    <label className={`button ${primary ? "primary" : "outline"}`}>
      <input
        id={id}
        type="file"
        multiple
        {...(folder ? { webkitdirectory: "" } : { accept: ".xml,.pdf,application/xml,text/xml,application/pdf" })}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = "" // so that the same files can be chosen again after a fix
          if (files.length) onChoose(files)
        }}
      />
      {label}
    </label>
  )
}
