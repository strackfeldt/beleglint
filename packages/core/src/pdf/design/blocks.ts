// What a layout is made of. A layout describes a page with these blocks, and engine.ts places them: where lines
// and pages break is decided there. All of it is plain data. Sizes are in points.

export const mm = (n: number) => (n * 72) / 25.4

/** What a colour is for. The design says which one it is. */
export type Ink =
  | "text"
  | "muted"
  | "line"
  /** The accent colour, as an area. */
  | "accent"
  /** The accent colour, dark enough for text and thin lines on white. */
  | "accentText"
  /** Black or white, whichever is easier to read on the accent colour. */
  | "onAccent"

export interface TextLook {
  readonly size?: number
  /** From one line to the next. */
  readonly leading?: number
  readonly bold?: boolean
  readonly ink?: Ink
  readonly align?: "right"
  /** An amount with its currency: all of it stays on one line, if need be in smaller type. */
  readonly whole?: boolean
}
interface TextBlock extends TextLook {
  readonly type: "text"
  readonly text: string
  /** Cut what does not fit on one line. Only for what stands in full elsewhere. */
  readonly cut?: boolean
}
export interface Column {
  /** Columns without one share what is left. */
  readonly width?: number
  readonly block: Block
  /** Show it again where the row continues on another page. */
  readonly again?: boolean
}
export interface TableColumn {
  readonly head: string
  /** As wide as its longest text, up to this. Numbers never break, whatever it is. The column without one gets the rest. */
  readonly max?: number
  readonly align?: "right"
}
export type Block =
  | TextBlock
  /** "Page 1 of 3". */
  | (TextLook & { readonly type: "pageNumber" })
  /** Left out at the top of a page. */
  | { readonly type: "space"; readonly height: number }
  /** Goes on at this height of the first page, or right here if that is above. */
  | { readonly type: "from"; readonly y: number }
  | { readonly type: "rule"; readonly ink: Ink; readonly thickness: number; /** Left out at the top of a page. */ readonly between?: boolean; readonly width?: number }
  | { readonly type: "logo"; readonly width: number; readonly height: number; readonly align?: "right" }
  | {
      readonly type: "stack"
      readonly blocks: ReadonlyArray<Block>
      /** On one page, if it fits on one. */
      readonly keep?: boolean
      /** The first blocks that are never the last ones on a page. */
      readonly heading?: number
      /** Shown first on every page that it continues on. */
      readonly again?: Block
    }
  | { readonly type: "row"; readonly columns: ReadonlyArray<Column>; readonly gap: number }
  /** Side by side in two columns, except for what would be higher than `max` there. */
  | { readonly type: "pairwise"; readonly blocks: ReadonlyArray<{ readonly block: Block; readonly wide?: boolean }>; readonly gap: number; readonly below: number; readonly max: number }
  | { readonly type: "table"; readonly columns: ReadonlyArray<TableColumn>; readonly rows: ReadonlyArray<ReadonlyArray<ReadonlyArray<TextLook & { readonly text: string }>>>; readonly gap: number; readonly look: TextLook; readonly headLook: TextLook; readonly rule: Ink; readonly padding: number }
  /** An area of colour from one edge of the paper to the other. */
  | { readonly type: "band"; readonly ink: Ink; readonly padding: number; readonly block: Block }

export interface Fixed {
  readonly on: "first" | "next" | "all"
  readonly x: number
  readonly width: number
  /** From the top of the page to the top of the block, or to its bottom. What flows ends above the latter. */
  readonly top?: number
  readonly bottom?: number
  readonly block: Block
}
export interface Layout {
  readonly left: number
  readonly width: number
  /** Where the first page and the others begin, and where all of them end. */
  readonly top: number
  readonly nextTop: number
  readonly bottom: number
  readonly body: Block
  readonly fixed: ReadonlyArray<Fixed>
}

export const text = (s: string, look: TextLook & { readonly cut?: boolean } = {}): Block => ({ type: "text", text: s, ...look })
export const space = (height: number): Block => ({ type: "space", height })
export const stack = (blocks: ReadonlyArray<Block>, more: { readonly keep?: boolean; readonly heading?: number; readonly again?: Block } = {}): Block => ({ type: "stack", blocks, ...more })
export const row = (gap: number, ...columns: ReadonlyArray<Column>): Block => ({ type: "row", gap, columns })
