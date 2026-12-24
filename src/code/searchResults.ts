/** What the Search panel shows: text search hits or references to a symbol. */
import { reactive } from 'vue'
import type { SearchHit } from '@/lib/backend'

export const searchResults = reactive({
  title: '',
  hits: [] as SearchHit[],
  busy: false,
  error: '',
})
export function showHits(title: string, hits: SearchHit[]): void { Object.assign(searchResults, { title, hits, busy: false, error: '' }) }
