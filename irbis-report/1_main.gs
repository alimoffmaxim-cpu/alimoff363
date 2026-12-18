/**
 * Отчёт «Ирбис»: статистика VK Реклама (ads.vk.com) → Google Таблица «Ирбис — отчёт VK Реклама».
 * 1 кабинет VK = 1 город (лист «⚙ Настройки», колонка A).
 *
 * Скрипт только пишет лист «Данные» (1 строка = 1 день одного города: расход без НДС, показы, клики, лиды).
 * «Сводная» и листы городов — формулы из «Данных» и «⚙ Настройки», скрипт их не трогает.
 * СЕКРЕТОВ В КОДЕ НЕТ: ключ KIT Global (или токен кабинета) вводится через меню «Ирбис» и хранится в Свойствах скрипта.
 */

const IRB = {
  SETTINGS_SHEET: '⚙ Настройки',
  DATA_SHEET: 'Данные',
  LEVEL: 'campaigns',              // объекты VK, по которым суммируется итог кабинета
  LEADS_METRIC: 'base.vk.result',  // «лиды» по умолчанию: результат по цели кампании; своя — в колонке C настроек
  REFRESH_DAYS: 3,                 // последние N дней перезагружаются (VK досчитывает конверсии)
  UPDATE_HOUR: 1,                  // автообновление раз в сутки около 01:00
  TIMEZONE: 'Europe/Moscow',
  STATUS_CELL: 'N5',               // статус последнего запуска; N4 — время последнего обновления
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Ирбис')
    .addItem('🔄 Загрузить новые данные из VK', 'irbMenuUpdate')
    .addItem('⏰ Включить автообновление', 'irbSetupTrigger')
    .addItem('🩺 Проверить автообновление', 'irbCheckUpdates')
    .addSeparator()
    .addItem('🔑 Ввести ключ KIT Global', 'irbPromptKitKey')
    .addItem('🔑 Ввести токен кабинета (eLama)', 'irbPromptToken')
    .addItem('🔑 Подключить кабинет по client_id / secret', 'irbConnectCreds')
    .addItem('🔍 Подобрать метрику лидов (лист «VK debug»)', 'irbDebugMetrics')
    .addToUi();
}

/** Триггер раз в сутки и пункт меню: догрузить данные всех городов по вчера. */
function irbDailyUpdate(e) {
  const who = e ? ' (ночной запуск)' : ' (вручную)';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30 * 1000)) throw new Error('Данные уже загружаются, попробуйте через минуту.');
  try {
    const res = irbSyncAll_();
    if (res.errors.length) throw new Error('Не загрузились: ' + res.errors.join(' | '));
    irbStatus_('✅ ' + irbNow_() + who + ' — данные по ' + irbRu_(irbYesterday_()));
    return res;
  } catch (err) {
    irbStatus_('❌ ' + irbNow_() + who + ' — ' + err.message);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function irbStatus_(text) {
  try {
    const sh = irbSettingsSheet_();
    sh.getRange(IRB.STATUS_CELL).setValue(String(text).slice(0, 300));
    if (text.charAt(0) === '✅') sh.getRange('N4').setValue(irbNow_());
  } catch (e) { /* лист настроек недоступен */ }
}

function irbNow_() { return Utilities.formatDate(new Date(), IRB.TIMEZONE, 'dd.MM.yyyy HH:mm'); }
function irbYesterday_() { return Utilities.formatDate(new Date(Date.now() - IRB_DAY_MS), IRB.TIMEZONE, 'yyyy-MM-dd'); }
function irbRu_(iso) { return iso.split('-').reverse().join('.'); }

function irbMenuUpdate() {
  irbAlert_(function () {
    const res = irbDailyUpdate();
    const parts = Object.keys(res.added).map(function (n) { return '• ' + n + ': ' + res.added[n] + ' дн.'; });
    return 'Готово. Загружено:\n' + (parts.join('\n') || 'нет новых дней');
  });
}

function irbSetupTrigger(quiet) {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'irbDailyUpdate'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('irbDailyUpdate').timeBased().everyDays(1).atHour(IRB.UPDATE_HOUR).nearMinute(0)
    .inTimezone(IRB.TIMEZONE).create();
  if (quiet === true) return;
  try {
    SpreadsheetApp.getUi().alert('Автообновление включено: каждый день около ' + IRB.UPDATE_HOUR +
      ':00 по Москве, данные по вчера; последние ' + IRB.REFRESH_DAYS + ' дня загружаются заново.');
  } catch (e) { /* запуск из редактора */ }
}

function irbCheckUpdates() {
  const n = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'irbDailyUpdate'; }).length;
  const last = String(irbSettingsSheet_().getRange(IRB.STATUS_CELL).getValue() || 'ещё не запускалось');
  SpreadsheetApp.getUi().alert((n ? '✅ Автообновление включено (около ' + IRB.UPDATE_HOUR + ':00 по Москве).'
    : '❌ Автообновление выключено: «Ирбис → Включить автообновление».') +
    (n > 1 ? '\n⚠ Триггеров несколько (' + n + '): нажмите «Включить автообновление», останется один.' : '') +
    '\n\nПоследний запуск: ' + last);
}

function irbAlert_(fn) {
  const ui = SpreadsheetApp.getUi();
  try { ui.alert(fn()); } catch (e) { ui.alert('Ошибка: ' + e.message); }
}
