import type {Course} from './types'

// Earlier API releases identify courses by title. Unknown courses retain their own theme.
const coverTitles: Record<string, string> = {
 'ai-shorts': 'Ролики с ИИ: от идеи до MP4',
 foundations: 'Основы ИИ и инструменты',
 text: 'Текст и исследования с ИИ',
 media: 'Медиа с ИИ: изображения, видео и звук',
 coding: 'Вайбкодинг: от идеи до рабочего прототипа',
 automation: 'Автоматизация с ИИ: от поручения к процессу',
 'gamedev-starter': 'AI GameDev Starter',
 'video-editing-workshop': 'Монтаж видео: от референса до финального кадра',
}

export function courseCoverKey(course: Pick<Course, 'practice_key' | 'title'>) {
 if (course.practice_key && Object.hasOwn(coverTitles, course.practice_key)) return course.practice_key
 return Object.keys(coverTitles).find(key => coverTitles[key] === course.title)
}

export const courseCoverUrl = (key: string) => `/courses/covers/${key}.webp`
