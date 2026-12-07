import { withRequestDeadline, RequestTimeoutError } from './request-deadline.ts'
import { isDemo } from './api'
import { initData } from './tg'
import { useStore } from '../store'
import { requestAcademyApi } from './academy-transport'
import { AcademyRequestError, type AcademySeed } from './academy-types'
export { safeAcademyUrl } from './academy-types'
export type { AcademyEntity, AcademySourceLink } from './academy-types'

const messages: Record<string,string> = {
  forbidden:'Недостаточно прав.',not_found:'Запись не найдена.',not_published:'Материал ещё готовится к публикации.',
  enrollment_required:'Сначала запишись на курс.',prerequisite_required:'Сначала заверши подготовительный курс или подтверди входной уровень.',
  version_conflict:'Запись уже изменена. Обнови страницу перед сохранением.',content_required:'Перед публикацией добавь готовый материал.',
  assessment_required:'Для публикации проверки знаний настрой вопросы и ответы.',assessment_not_configured:'Проверка пока не настроена.',
  review_required:'Это задание завершается после проверки работы.',quiz_required:'Для завершения пройди проверку знаний.',
  self_review_forbidden:'Нельзя оценивать собственную работу.',passing_score_required:'Для зачёта необходимо не менее 70 баллов.',
  critical_gate_failed:'Не выполнен обязательный критерий.',attempt_limit:'Попытки исчерпаны. Обратись к преподавателю.',
  already_submitted:'Работа уже ожидает проверки.',artifact_required:'Добавь текст работы или ссылку на результат.',
  access_required:'Для этого курса требуется отдельный доступ.',course_incomplete:'Сначала выполни обязательные занятия.',
  capstone_required:'Для сертификата требуется успешная защита проекта.',invalid_url:'Используй открытую HTTPS-ссылку без ключей доступа.',
  timeout:'Сервер не ответил вовремя. Обнови данные, чтобы проверить результат действия.',
  academy_not_ready:'Учебные материалы пока недоступны. Повтори позже.',network:'Нет связи с сервером. Попробуй ещё раз.',
  access_forbidden:'Материал пока недоступен. Проверь публикацию курса и своё зачисление.',
  prerequisites_required:'Сначала заверши подготовительный курс или подтверди входной уровень.',
  approval_required:'Сначала переведи запись в статус «Готов к публикации».',
  source_unverified:'Перед публикацией источника подтверди права, доступность ссылки и дату проверки.',
  rubric_required:'Назначь опубликованную рубрику оценивания.',review_pending:'Работа уже ожидает проверки.',
  completion_required:'Для подтверждения заверши обязательные занятия и успешно защити проект.',
  scores_invalid:'Заполни баллы по каждому критерию в пределах указанного максимума.',
  evidence_required:'Добавь HTTPS-ссылку на проект для подтверждения уровня.',
  source_link_invalid:'Проверь код источника и код курса, модуля или занятия.',
  artifact_invalid:'Добавь текст работы или корректную HTTPS-ссылку на результат.',
  payment_required:'Для продолжения открой доступ к курсу через его страницу.',
  product_not_found:'Продукт курса пока недоступен. Обратись к автору.',
  storage_unavailable:'Хранилище файлов пока не подключено. Сохрани текст или постоянную ссылку на работу.',
  file_invalid:'Проверь формат и размер файла: до 10 МБ, PDF, PNG, JPEG, WEBP, TXT или ZIP.',
  file_metadata_mismatch:'Загруженный файл не соответствует выбранному. Прикрепи его заново.',
  file_content_invalid:'Формат содержимого файла не прошёл проверку. Выбери другой файл.',
  file_upload_incomplete:'Загрузка файла не завершена. Попробуй прикрепить его заново.',
  file_forbidden:'Нет доступа к этому вложению.',
  consent_required:'Подтверди согласие на публичную публикацию работы.',
  portfolio_artifact_required:'Для портфолио добавь текст или постоянную публичную ссылку без параметров доступа.',
}
let demo: Promise<any> | undefined
async function demoClient() {
  demo ??= (async () => {
    const [{ createAcademyEngine }, { createAcademySnapshotStorage }] = await Promise.all([import('./academy-domain'), import('./academy-storage')])
    const key='og:courses:preview:v1'
    const storage=createAcademySnapshotStorage<any>(localStorage,key)
    window.addEventListener('storage',event=>{if(event.key===key||event.key===null)storage.invalidate()})

    // Published builds exclude authored bodies and grading keys from demo assets by default.
    if (import.meta.env.DEV || import.meta.env.VITE_ACADEMY_PUBLIC_DEMO === 'true') {
      const { default: authored } = await import('../../content/ai-academy/catalog.learning.json')
      return createAcademyEngine(authored as AcademySeed, storage)
    }
    const [{ default: outline }, { academyPreviewTitles }] = await Promise.all([
      import('../../content/ai-academy/catalog.normalized.json'),
      import('./academy-programs'),
    ])
    return createAcademyEngine(academyPreviewTitles(outline as AcademySeed), {
      ...storage,
      load() {
        const snapshot = storage.load()
        return snapshot && academyPreviewTitles(snapshot)
      },
    })
  })()
  return demo
}
export async function academyRequest<T=any>(action: string, payload: Record<string,unknown> = {}): Promise<T> {
  try {
    payload={...payload}
    for(const key of ['q','level','direction','parent_code','language','source_type']) if(payload[key]==='')delete payload[key]
    if (isDemo) {
      const me=useStore.getState().me
      return await (await demoClient())({id:me?.id ?? 1,is_admin:me?.is_admin ?? false,commerce:useStore.getState().courses},action,payload)
    }
    return await requestAcademyApi<T>(action, payload, initData, import.meta.env.VITE_API_URL ?? '')
  } catch (error) {
    const code=error instanceof Error ? error.message : 'unknown'
    const normalized=code.replace(/^academy_/,'')
    throw new AcademyRequestError(normalized, messages[normalized] ?? messages[code] ?? `Не удалось выполнить действие (${code}).`)
  }
}

export async function academyPublicRequest(action:'certificate_public'|'portfolio_public',payload:Record<string,unknown>){
  if(isDemo){const me=useStore.getState().me;return(await demoClient())({id:me?.id??1,is_admin:false},action,payload)}
  try {
    return await withRequestDeadline(async signal => {
      const res=await fetch(`${import.meta.env.VITE_API_URL??''}/academy_public`,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body:JSON.stringify({action,payload}),signal})
      if(!res.ok)throw new Error('Подтверждение недоступно или ссылка отозвана.')
      return await res.json()
    })
  } catch (error) {
    if (error instanceof RequestTimeoutError) throw new Error(messages.timeout)
    throw error
  }
}

// A deliberately small public sample. It never calls the live API or inherits admin rights.
let sample: Promise<any> | undefined
export async function academyDemoRequest<T=any>(action: string, payload: Record<string,unknown> = {}): Promise<T> {
  sample ??= Promise.all([import('./academy-domain'),import('./academy-storage'),import('../../content/ai-academy/demo.sample.json')]).then(([{createAcademyEngine},{createAcademySampleStorage},{default:seed}])=>{
    const key='og:academy:sample:v1',storage=createAcademySampleStorage<any>(localStorage,key,seed)
    window.addEventListener('storage',event=>{if(event.key===key||event.key===null)storage.invalidate()})
    return createAcademyEngine(seed as any,storage)
  })
  try { return await (await sample)({id:1,is_admin:false},action,payload) }
  catch (error) {
    const code = error instanceof Error ? error.message : 'unknown'
    const normalized = code.replace(/^academy_/, '')
    throw new AcademyRequestError(normalized, messages[normalized] ?? messages[code] ?? 'Действие недоступно в демо.')
  }
}
