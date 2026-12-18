// ---------- Токен VK через KIT Global (бывший ZaleyCash) ----------
// Секретный ключ KIT → токен KIT (1 час) → VK-токен кабинета (10 минут) → API VK Рекламы.
// Ключ KIT один на все кабинеты, хранится в Свойствах скрипта (меню «Ирбис → Ввести ключ KIT Global»).
// id кабинета в KIT — колонка L листа «⚙ Настройки». Токены живут только в кэше скрипта.

const IRB_KIT_API = 'https://api.kit.global/api/v2';
const IRB_KIT_KEY = 'KIT_SECRET_KEY';

function irbKitKey_() { return PropertiesService.getScriptProperties().getProperty(IRB_KIT_KEY); }

/** VK-токен кабинета из KIT; кэш 8 минут (живёт 10). fresh — получить заново после 401. */
function irbKitVkToken_(cab, fresh) {
  const cache = CacheService.getScriptCache(), key = 'KIT_VK_' + cab.kitId;
  if (!fresh) { const t = cache.get(key); if (t) return t; }
  const res = irbKitPost_('/vk_advert/token', { id: String(cab.kitId) }, false);
  const token = res.accessToken;
  if (!token) throw new Error('KIT не выдал токен VK для кабинета ' + cab.kitId);
  cache.put(key, token, 8 * 60);
  return token;
}

/** Токен KIT (живёт час); кэш 50 минут. */
function irbKitToken_(fresh) {
  const cache = CacheService.getScriptCache();
  if (!fresh) { const t = cache.get('KIT_TOKEN'); if (t) return t; }
  const secret = irbKitKey_();
  if (!secret) throw new Error('не введён ключ KIT Global: меню «Ирбис → Ввести ключ KIT Global».');
  const res = irbKitCall_('/token', secret, {});
  if (!res.access_token) throw new Error('KIT не выдал токен: проверьте ключ.');
  cache.put('KIT_TOKEN', res.access_token, 50 * 60);
  return res.access_token;
}

/** POST к KIT с токеном KIT; при 401 токен KIT берётся заново. */
function irbKitPost_(path, body, retried) {
  try {
    return irbKitCall_(path, irbKitToken_(retried), body);
  } catch (e) {
    if (!retried && /401|403/.test(e.message)) return irbKitPost_(path, body, true);
    throw e;
  }
}

/** Один запрос к KIT: проверяет и HTTP-статус, и поле code в ответе; 429/5xx — до 4 повторов. */
function irbKitCall_(path, bearer, body, attempt) {
  attempt = attempt || 0;
  const resp = UrlFetchApp.fetch(IRB_KIT_API + path, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body || {}),
    headers: { Authorization: 'Bearer ' + bearer }, muteHttpExceptions: true,
  });
  const http = resp.getResponseCode();
  if ((http === 429 || http >= 500) && attempt < 4) {
    Utilities.sleep(2000 * Math.pow(2, attempt));
    return irbKitCall_(path, bearer, body, attempt + 1);
  }
  let d = {};
  try { d = JSON.parse(resp.getContentText() || '{}'); } catch (e) { /* не JSON */ }
  const code = Number(d.code || http);
  if (http !== 200 || code !== 200) {
    throw new Error('KIT ' + path + ' → ' + (code || http) + ': ' + irbMask_(d.message || resp.getContentText()));
  }
  return d.response || {};
}

/** Меню: ввести секретный ключ KIT Global (один на все кабинеты) и проверить его. */
function irbPromptKitKey() {
  const key = irbAskText_('Ключ KIT Global', 'Вставьте секретный ключ API KIT Global:').replace(/^Bearer\s+/i, '');
  if (!key) return;
  PropertiesService.getScriptProperties().setProperty(IRB_KIT_KEY, key);
  CacheService.getScriptCache().removeAll(['KIT_TOKEN']);
  const cab = irbCities_().filter(function (c) { return c.kitId; })[0];
  if (!cab) { SpreadsheetApp.getUi().alert('Ключ сохранён. Впишите id кабинета KIT в колонку L настроек.'); return; }
  // Всё остальное — сразу, без отдельных пунктов меню: проверка кабинета, автообновление, загрузка.
  irbAlert_(function () {
    irbCheckCabinet_(cab, true);
    irbSetupTrigger(true);
    const res = irbDailyUpdate();
    const parts = Object.keys(res.added).map(function (n) { return '• ' + n + ': ' + res.added[n] + ' дн.'; });
    return 'Готово: ключ сохранён, кабинет «' + cab.name + '» подключён, автообновление включено (каждый день ~' +
      IRB.UPDATE_HOUR + ':00 МСК).\nЗагружено:\n' + (parts.join('\n') || 'нет новых дней');
  });
}
