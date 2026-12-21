import { create } from 'zustand'
import { readStorage, writeStorage } from '@/utils/useLocalStorageState'

export type ResizableColumn = 'album' | 'added' | 'playlists'
type Widths = Partial<Record<ResizableColumn, number>>

const KEY = 'columnWidths'
const isTables = (v: unknown): v is Record<string, Widths> => typeof v === 'object' && v !== null

/** Dragged column widths per table. A store, so every table on a page stays in step. */
export const useColumnStore = create<{
  tables: Record<string, Widths>
  setWidth: (table: string, column: ResizableColumn, width: number | null) => void
}>((set) => ({
  tables: readStorage<Record<string, Widths>>(KEY, {}, isTables),
  setWidth: (table, column, width) =>
    set((s) => {
      const next = { ...s.tables[table] }
      if (width == null) delete next[column]
      else next[column] = width
      const tables = { ...s.tables, [table]: next }
      writeStorage(KEY, tables)
      return { tables }
    }),
}))
