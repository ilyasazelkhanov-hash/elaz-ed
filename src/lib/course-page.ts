// Course page content that only the courses screen needs: questions and the author block.
// Kept out of og-practice.ts, which the main chunk loads for news and home.
import courseFaq from '../../content/ai-practice-2026-10-25/course-faq.json' with {type:'json'}
import expert from '../../content/expert/ilyas.json' with {type:'json'}
import { lessonsLabel, practiceDuration, practiceMinutes, practiceResult, type PracticeCourse } from './og-practice.ts'

const weeksLabel = (n: number) => {
 const a = Math.abs(n) % 100, b = a % 10
 return `${n} ${a > 10 && a < 20 ? 'недель' : b === 1 ? 'неделю' : b >= 2 && b <= 4 ? 'недели' : 'недель'}`
}

export type PracticeFaqItem = {id: string; question: string; answer: string}
/** Course page questions from content/ai-practice-2026-10-25/course-faq.json, filled with this course's numbers. */
export function practiceFaq(course: Pick<PracticeCourse, 'key' | 'project' | 'lessons'>): PracticeFaqItem[] {
 const total = practiceDuration(course), count = course.lessons.length
 const weeks = Math.max(1, Math.ceil(count / 2))
 // Two lessons a week of average length, rounded to 5 minutes.
 const weekly = count ? Math.round(total / count * Math.min(2, count) / 5) * 5 : 0
 const values: Record<string, string> = {
  result: practiceResult(course), lessons: lessonsLabel(count), duration: practiceMinutes(total),
  weekly: practiceMinutes(weekly), weeks: weeksLabel(weeks),
 }
 return courseFaq.items.map(item => ({id: item.id, question: item.question, answer: item.answer.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match)}))
}

/** The author block of a course page: content/expert/ilyas.json, the same source as the author's page /ilyas. */
export const practiceAuthor = {
 name: expert.name,
 line: expert.lead.split(/(?<=\.)\s/)[0],
 photo: (expert as {photo?: string}).photo ?? null,
 // scripts/expert-prerender.mjs publishes the author's page at this path.
 href: '/ilyas',
}
