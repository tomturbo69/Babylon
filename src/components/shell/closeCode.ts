import { closeCodePanel } from '@/layout'
import { closeDocument } from '@/stores/documents'

/** Closes an open file, offering to save it first. Resolves false if the user kept it open. */
export async function closeCode(path: string): Promise<boolean> {
  if (!await closeDocument(path)) return false
  closeCodePanel(path)
  return true
}
