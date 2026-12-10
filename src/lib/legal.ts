// Ссылки на правовые документы OG: оферта, политика конфиденциальности, условия возврата.
// Ссылка появляется только у опубликованного документа. Пока владелец не заполнил шаблоны
// и не снял draft (пакет P0-07, content/legal/*.md), все ссылки null и интерфейс их не показывает.
// При слиянии с P0-07 этот файл заменяет его версия; экраны читают ссылку только через legalLink().

export type LegalDocument = 'offer' | 'privacy' | 'refund'

export const legalLinks: Readonly<Record<LegalDocument, string | null>> = {offer: null, privacy: null, refund: null}

/** Адрес опубликованного документа или null, если документ ещё черновик. */
export function legalLink(document: LegalDocument): string | null {
 return legalLinks[document] ?? null
}
