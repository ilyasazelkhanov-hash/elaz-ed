# News cover assets

`chatgpt-images-2-6/part-*.b64` contains the ordered base64 source of the animated cover. The source is split into deterministic text fragments; it is not a different image format or a recompressed image.

`npm run build` reconstructs `public/news/chatgpt-images-2-6.gif` before Vite copies static assets. `npm run news:assets` also reconstructs it for local development. The script uses only Node built-ins, requires no network or credentials, and fails before writing if a fragment is missing or the resulting size or SHA256 differs.

- Output: 1,989,275 bytes, GIF89a.
- SHA256: `951d3a2e33e026aa97eba0e933da653fe9642bb46d40227e958e0e60c75b35ee`.
- Public path: `/news/chatgpt-images-2-6.gif`.
- Validation: `npm run test:news-assets`; also included in `npm run test:all`.

The generated GIF is ignored by Git. The committed fragments and checksum are the reproducible source of truth.

## NEWS v2: слайды 16 ноября исторические

`2026-11-16/render.py` и `2026-11-16/manifest.json` сохранены как история пакета 16 ноября. Такие обложки (слайд с повтором заголовка, счётчиком и дисклеймером) запрещены [стандартом NEWS v2](../../docs/editorial/NEWS-FORMAT.md#4-картинки): обложка новости это официальный кадр анонса 16:9 от 1200 px с подписью «Кадр: Компания». Скрипт `render.py` пишет в путь вне репозитория и для новых новостей не используется.
