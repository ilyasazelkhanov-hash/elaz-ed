import {e} from '../free-start-prerender.mjs'

export const studioModules = {
 scene: {
  assets: '<link rel="stylesheet" href="/expert/scene.css"><script defer src="/expert/scene.js"></script>',
  render: () => `<section class="og-scene" aria-labelledby="og-scene-title">
 <h2 id="og-scene-title">Как я собрал OG CRE8R</h2>
 <fieldset data-og-scene>
  <legend>Какой кадр выбрать, если зритель на телефоне должен разглядеть экран?</legend>
  <input type="radio" name="og-shot" id="og-wide" value="wide"><label for="og-wide">Общий план</label>
  <input type="radio" name="og-shot" id="og-detail" value="detail"><label for="og-detail">Акцент на экране</label>
  <div class="og-stage">
   <div class="og-shot-copy"><b>От идеи к первому кадру</b><span>Разбор в OG CRE8R</span></div>
   <img src="/og/image-brief.png" width="1200" height="630" alt="Оригинальная обложка разбора OG CRE8R">
  </div>
  <p class="og-wide-caption" data-og-shot-feedback="wide">Общий план знакомит с темой: зритель видит заголовок и обложку сразу. Но сам экран на телефоне будет мелким.</p>
  <p class="og-detail-caption" data-og-shot-feedback="detail">Для деталей лучше акцент на экране: обложка крупнее, а подпись не отвлекает. Общий план лучше оставить для знакомства с темой.</p>
  <div class="og-scene-status" data-og-shot-status role="status"></div>
 </fieldset>
 <a class="btn main" href="/start/image-brief">Сделать самому</a>
</section>`,
 },
 brief: {
  assets: '<script defer src="/expert/brief.js"></script>',
  render: ({contact}) => `<section aria-labelledby="og-brief-title">
 <h2 id="og-brief-title">Хочу такое для своего проекта</h2>
 <form class="card" data-og-brief data-contact="${e(contact)}" hidden>
  <p><label for="og-project-type">Для кого приложение</label><br>
  <select id="og-project-type" name="type" required>
   <option value="">Выбери формат</option><option>Школа</option><option>Клуб</option><option>Бренд</option><option>Другой проект</option>
  </select></p>
  <p><label for="og-project-task">Что человек должен сделать в первые пять минут?</label><br>
  <textarea id="og-project-task" name="task" required maxlength="500" rows="3" style="width:100%;box-sizing:border-box"></textarea></p>
  <button class="btn alt" type="submit">Открыть черновик в Telegram</button>
  <button class="btn alt" type="button" data-og-brief-copy>Скопировать бриф</button>
  <p>Сообщение можно отредактировать перед отправкой. Если Telegram не подставит текст, вставь скопированный бриф в чат.</p>
  <div data-og-brief-manual hidden>
   <label for="og-brief-text">Текст брифа для ручного копирования</label><br>
   <textarea id="og-brief-text" rows="5" readonly style="width:100%;box-sizing:border-box"></textarea>
  </div>
  <p data-og-brief-status role="status"></p>
 </form>
 <a href="${e(contact)}" rel="noopener">Написать Ильясу напрямую</a>
</section>`,
 },
}
