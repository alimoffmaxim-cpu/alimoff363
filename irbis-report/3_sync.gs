// ---------- Города с листа настроек и загрузка статистики в лист «Данные» ----------
// «Данные»: 1 строка = 1 день одного города: дата, город, расход без НДС, показы, клики, лиды.

const IRB_DATA_HEAD = ['Дата', 'Город', 'Расход без НДС', 'Показы', 'Клики', 'Лиды'];

/** Города из «⚙ Настройки»: [{name, row, metric, start, kitId}] — до первой пустой строки, «#» в начале = пропуск. */
function irbCities_() {
  const sh = irbSettingsSheet_();
  const n = Math.max(sh.getLastRow() - 1, 0);
  const rows = n ? sh.getRange(2, 1, n, 12).getValues() : [];
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone(), out = [];
  for (let i = 0; i < rows.length; i++) {
    const name = String(rows[i][0] || '').trim();
    if (!name) break;
    if (name.charAt(0) === '#') continue;
    const d = rows[i][3];
    out.push({
      name: name, row: i + 2,
      metric: String(rows[i][2] || '').trim() || IRB.LEADS_METRIC,
      start: d instanceof Date ? Utilities.formatDate(d, tz, 'yyyy-MM-dd') : '',
      kitId: String(rows[i][11] || '').trim(),   // L: id кабинета в KIT Global
    });
  }
  if (!out.length) throw new Error('На листе «' + IRB.SETTINGS_SHEET + '» не указано ни одного города.');
  return out;
}

function irbSettingsSheet_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(IRB.SETTINGS_SHEET);
  if (!sh) throw new Error('Нет листа «' + IRB.SETTINGS_SHEET + '».');
  return sh;
}

/** Догружает каждый город с (последняя дата − REFRESH_DAYS) или со старта теста — по вчера. */
function irbSyncAll_() {
  const store = irbReadData_(), yesterday = irbYesterday_();
  Object.keys(store).forEach(function (k) { if (store[k][0] > yesterday) delete store[k]; });   // неполные дни
  const res = { added: {}, errors: [] };
  irbCities_().forEach(function (cab) {
    const cell = irbSettingsSheet_().getRange(cab.row, 2);
    try {
      const last = Object.keys(store).filter(function (k) { return store[k][1] === cab.name; })
        .map(function (k) { return store[k][0]; }).sort().pop();
      let from = last ? irbAddDays_(last, 1 - IRB.REFRESH_DAYS) : (cab.start || irbAddDays_(yesterday, -29));
      if (cab.start && from < cab.start) from = cab.start;
      if (from > yesterday) { res.added[cab.name] = 0; cell.setValue('⏳ тест ещё не начался'); return; }
      const days = irbFetchCabinet_(cab, from, yesterday);
      Object.keys(days).forEach(function (d) { store[d + '|' + cab.name] = [d, cab.name].concat(days[d]); });
      res.added[cab.name] = Object.keys(days).length;
      cell.setValue('✅ ' + irbNow_() + ' — данные по ' + irbRu_(yesterday));
    } catch (e) {
      res.errors.push(cab.name + ': ' + e.message);
      cell.setValue('❌ ' + irbNow_() + ' — ' + e.message.slice(0, 150));
    }
  });
  irbWriteData_(store);
  return res;
}

/** Итоги кабинета по дням: {дата: [расход, показы, клики, лиды]} — каждый день периода, даже без показов. */
function irbFetchCabinet_(cab, dateFrom, dateTo) {
  const days = {};
  for (let d = dateFrom; d <= dateTo; d = irbAddDays_(d, 1)) days[d] = [0, 0, 0, 0];
  const group = cab.metric.split('.')[0];
  const metrics = group === 'base' ? 'base' : 'base,' + group;
  const ids = irbObjectIds_(cab);
  for (let from = dateFrom; from <= dateTo; from = irbAddDays_(from, 90)) {
    const to = irbAddDays_(from, 89) < dateTo ? irbAddDays_(from, 89) : dateTo;
    for (let i = 0; i < ids.length; i += 100) {
      const res = irbApiGet_(cab, '/statistics/' + IRB.LEVEL + '/day.json',
        { id: ids.slice(i, i + 100).join(','), date_from: from, date_to: to, metrics: metrics });
      (res.items || []).forEach(function (item) {
        (item.rows || []).forEach(function (r) {
          const t = days[r.date];
          if (!t) return;
          const b = r.base || {};
          t[0] += irbNum_(b.spent); t[1] += irbNum_(b.shows); t[2] += irbNum_(b.clicks);
          t[3] += irbNum_(irbPath_(r, cab.metric));
        });
      });
    }
  }
  Object.keys(days).forEach(function (d) { days[d][0] = Math.round(days[d][0] * 100) / 100; });
  return days;
}

/** ID всех кампаний кабинета (включая остановленные). */
function irbObjectIds_(cab) {
  const ids = [];
  for (let offset = 0; ; ) {
    const res = irbApiGet_(cab, '/' + IRB.LEVEL + '.json', { fields: 'id', limit: 250, offset: offset });
    const items = res.items || [];
    items.forEach(function (it) { ids.push(it.id); });
    offset += items.length;
    if (!items.length || offset >= (res.count || 0)) break;
  }
  return ids;
}

function irbReadData_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(IRB.DATA_SHEET), store = {};
  if (!sh || sh.getLastRow() < 2) return store;
  const tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();   // даты в ячейках — по часовому поясу таблицы
  sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues().forEach(function (r) {
    const d = r[0] instanceof Date ? Utilities.formatDate(r[0], tz, 'yyyy-MM-dd') : String(r[0]).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !r[1]) return;
    store[d + '|' + r[1]] = [d, String(r[1]), irbNum_(r[2]), irbNum_(r[3]), irbNum_(r[4]), irbNum_(r[5])];
  });
  return store;
}

function irbWriteData_(store) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(IRB.DATA_SHEET) || ss.insertSheet(IRB.DATA_SHEET);
  const rows = Object.keys(store).sort().map(function (k) { return store[k]; });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, 6).clearContent();
  sh.getRange(1, 1, 1, 6).setValues([IRB_DATA_HEAD]).setFontWeight('bold');
  if (!rows.length) return;
  if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
  // Дата — целое число дней (как в Таблицах), без времени и часового пояса: формулы ищут её точным совпадением.
  sh.getRange(2, 1, rows.length, 6).setValues(rows.map(function (r) {
    const p = r[0].split('-');
    const serial = (Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])) - Date.UTC(1899, 11, 30)) / IRB_DAY_MS;
    return [serial, r[1], r[2], r[3], r[4], r[5]];
  }));
  sh.getRange(2, 1, rows.length, 1).setNumberFormat('dd.MM.yyyy');
  sh.getRange(2, 3, rows.length, 1).setNumberFormat('#,##0.00');
}

function irbPath_(obj, path) {
  return path.split('.').reduce(function (o, k) { return o == null ? undefined : o[k]; }, obj);
}

function irbAddDays_(s, n) {
  const p = s.split('-');
  return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + n)).toISOString().slice(0, 10);
}
