import { useQuery } from '@tanstack/react-query'
import { api } from '../../lib/api'

export type StoryChapter = {
  id: string
  title: string
  status: string
  text: string
  evidence: Array<{ label: string; value: string }>
}
export type StoryStep = { id: string; title: string; detail: string; view: string }
export type PeriodStoryData = {
  status: string
  headline: { title: string; subtitle: string }
  chapters: StoryChapter[]
  next_steps: StoryStep[]
}

export function usePeriodStory() {
  return useQuery({
    queryKey: ['period-story'],
    queryFn: () => api<PeriodStoryData>('/api/v1/analytics/period-story'),
  })
}
