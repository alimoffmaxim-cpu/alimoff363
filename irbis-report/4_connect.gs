// ---------- Подключение кабинетов и подбор метрики лидов (меню «Ирбис») ----------

/** Шаг 1: номер или название города. */
function irbAskCity_(title) {
  const ui = SpreadsheetApp.getUi(), cities = irbCities_();
  const list = cities.map(function (c, i) { return (i + 1) + ' — ' + c.name; }).join('\n');
  const a = ui.prompt(title, 'Шаг 1 из 2. Введите номер города (цифру), токен спросим следующим окном:\n' + list, ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return null;
  const text = a.getResponseText().trim(), num = text.match(/^\d+$/);
  const cab = num ? cities[Number(num[0]) - 1]
    : cities.filter(function (c) { return c.name.toLowerCase() === text.toLowerCase(); })[0];
  if (cab) return cab;
  ui.alert(text.length > 30 ? 'Похоже, сюда вставлен токен. Сначала номер города, токен — в следующем окне.'
    : 'Нет города «' + text + '». Введите цифру от 1 до ' + cities.length + '.');
  return null;
}

function irbAskText_(title, text) {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt(title, text, ui.ButtonSet.OK_CANCEL);
  return a.getSelectedButton() === ui.Button.OK ? a.getResponseText().trim() : '';
}

/** Основной способ: постоянный токен кабинета от eLama. */
function irbPromptToken() {
  const cab = irbAskCity_('Токен кабинета VK');
  if (!cab) return;
  const token = irbAskText_('Токен — ' + cab.name, 'Шаг 2 из 2. Вставьте токен API кабинета (из письма eLama):').replace(/^Bearer\s+/i, '');
  if (!token) return;
  irbSaveToken_(cab, token);
  irbCheckCabinet_(cab);
}

/** Запасной способ: client_id / client_secret кабинета (ads.vk.com → Настройки → Доступ к API). */
function irbConnectCreds() {
  const cab = irbAskCity_('Подключить кабинет VK');
  if (!cab) return;
  const id = irbAskText_('Кабинет «' + cab.name + '»', 'client_id:');
  if (!id) return;
  const secret = irbAskText_('Кабинет «' + cab.name + '»', 'client_secret:');
  if (!secret) return;
  irbSaveCreds_(cab, id, secret);
  irbCheckCabinet_(cab);
}

function irbCheckCabinet_(cab, quiet) {
  const cell = irbSettingsSheet_().getRange(cab.row, 2);
  try {
    const n = irbObjectIds_(cab).length;
    cell.setValue('✅ подключён, кампаний: ' + n + ' (' + irbNow_() + ')');
    if (quiet) return true;
    SpreadsheetApp.getUi().alert('Кабинет «' + cab.name + '» подключён, кампаний: ' + n + '.\nТеперь: Ирбис → Загрузить новые данные из VK.');
  } catch (e) {
    cell.setValue('❌ ошибка: ' + e.message.slice(0, 120));
    if (quiet) throw e;
    SpreadsheetApp.getUi().alert('Не удалось подключить «' + cab.name + '»: ' + e.message);
  }
}

/**
 * Подбор метрики лидов: все метрики первого города за период теста (по вчера) — на лист «VK debug».
 * Найдите число, равное лидам в кабинете за тот же период, и впишите имя метрики в колонку C настроек.
 */
function irbDebugMetrics() {
  irbAlert_(function () {
    const cab = irbCities_()[0], to = irbYesterday_();
    const from = cab.start && cab.start <= to ? cab.start : irbAddDays_(to, -6);
    const ids = irbObjectIds_(cab), sums = {};
    for (let i = 0; i < ids.length; i += 100) {
      const p = { id: ids.slice(i, i + 100).join(','), date_from: from, date_to: to, metrics: 'all' };
      let res;
      try { res = irbApiGet_(cab, '/statistics/' + IRB.LEVEL + '/day.json', p); } catch (e) {
        p.metrics = 'base,events,uniques,video,carousel,tps,playable,social_network,romi';
        res = irbApiGet_(cab, '/statistics/' + IRB.LEVEL + '/day.json', p);
      }
      (res.items || []).forEach(function (it) { (it.rows || []).forEach(function (r) { irbLeaves_(r, '', sums); }); });
    }
    const ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('VK debug') || ss.insertSheet('VK debug');
    sh.clearContents();
    const rows = Object.keys(sums).sort().map(function (k) { return [k, sums[k]]; });
    sh.getRange(1, 1, 1, 2).setValues([[cab.name + ': метрика (' + irbRu_(from) + ' — ' + irbRu_(to) + ')', 'Сумма']]);
    if (rows.length) sh.getRange(2, 1, rows.length, 2).setValues(rows);
    return 'Готово: метрики выписаны на лист «VK debug» (' + rows.length + ' шт.).';
  });
}

function irbLeaves_(obj, prefix, sums) {
  Object.keys(obj).forEach(function (k) {
    if (k === 'date') return;
    const v = obj[k], key = prefix ? prefix + '.' + k : k;
    if (v !== null && typeof v === 'object') irbLeaves_(v, key, sums);
    else if (v !== '' && isFinite(Number(v))) sums[key] = (sums[key] || 0) + Number(v);
  });
}
