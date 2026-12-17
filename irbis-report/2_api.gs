// ---------- API VK Реклама и токены (свой доступ на каждый кабинет = город) ----------
// Основной способ: ключ KIT Global + id кабинета в колонке L настроек (5_kit.gs). Запасные: постоянный токен (eLama),
// или client_id / client_secret кабинета; токен на 24 ч скрипт получает и продлевает сам.

const IRB_API = 'https://ads.vk.com/api/v2';
const IRB_DAY_MS = 24 * 3600 * 1000;

/** GET к API VK; 429, 5xx и сбои сети повторяются до 5 раз (пауза 2, 4, 8, 16 с). */
function irbApiGet_(cab, path, params, attempt) {
  attempt = attempt || 0;
  const qs = Object.keys(params || {})
    .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
  const again = function () { Utilities.sleep(2000 * Math.pow(2, attempt)); return irbApiGet_(cab, path, params, attempt + 1); };
  let resp;
  try {
    resp = UrlFetchApp.fetch(IRB_API + path + (qs ? '?' + qs : ''), {
      headers: { Authorization: 'Bearer ' + irbToken_(cab) }, muteHttpExceptions: true,
    });
  } catch (e) {
    if (attempt < 4 && !/не подключён|не выдал токен/.test(e.message)) return again();
    throw e;
  }
  const code = resp.getResponseCode();
  if (code === 401) {
    if (cab.kitId && irbKitKey_() && !cab.kitRetried) {   // VK-токен KIT живёт 10 минут — берём новый
      irbToken_(cab, true);
      return irbApiGet_(Object.assign({}, cab, { kitRetried: true }), path, params, attempt);
    }
    if (irbCreds_(cab) && !attempt) {   // токен по client_id истёк — получим новый; токен eLama не трогаем
      PropertiesService.getScriptProperties().deleteProperty(irbProp_('TOKEN', cab));
      return irbApiGet_(cab, path, params, 1);
    }
    throw new Error('VK ответил 401: токен недействителен или отозван. Запросите новый в eLama и введите через меню.');
  }
  if ((code === 429 || code >= 500) && attempt < 4) return again();
  if (code !== 200) throw new Error('VK API ' + path + ' → ' + code + ': ' + irbMask_(resp.getContentText()));
  return JSON.parse(resp.getContentText());
}

/** Имя свойства скрипта для города: VK_TOKEN_<hash> и т. п. */
function irbProp_(kind, cab) {
  const hash = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, cab.name, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('').slice(0, 12);
  return 'VK_' + kind + '_' + hash;
}

function irbCreds_(cab) {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty(irbProp_('CLIENT_ID', cab)), secret = p.getProperty(irbProp_('CLIENT_SECRET', cab));
  return id && secret ? { client_id: id, client_secret: secret } : null;
}

function irbToken_(cab, fresh) {
  if (cab.kitId && irbKitKey_()) return irbKitVkToken_(cab, fresh);   // KIT Global (5_kit.gs)
  const p = PropertiesService.getScriptProperties();
  const access = p.getProperty(irbProp_('TOKEN', cab));
  if (access && Date.now() < Number(p.getProperty(irbProp_('EXPIRES', cab)) || 0) - 5 * 60 * 1000) return access;
  const creds = irbCreds_(cab);
  if (!creds) throw new Error('кабинет не подключён: меню «Ирбис → Ввести ключ KIT Global» (или токен кабинета).');
  const refresh = p.getProperty(irbProp_('REFRESH', cab));
  let res = refresh ? irbOauth_('/oauth2/token.json',
    { grant_type: 'refresh_token', refresh_token: refresh, client_id: creds.client_id, client_secret: creds.client_secret }) : null;
  if (!res || !res.access_token) {
    const req = { grant_type: 'client_credentials', client_id: creds.client_id, client_secret: creds.client_secret };
    res = irbOauth_('/oauth2/token.json', req);
    if (!res.access_token && /limit|exceed|too many/i.test(JSON.stringify(res))) {   // не больше 5 токенов на кабинет
      irbOauth_('/oauth2/token/delete.json', { client_id: creds.client_id, client_secret: creds.client_secret });
      res = irbOauth_('/oauth2/token.json', req);
    }
    if (!res.access_token) throw new Error('VK не выдал токен (проверьте client_id и client_secret): ' + irbMask_(JSON.stringify(res)));
  }
  p.setProperties({
    [irbProp_('TOKEN', cab)]: res.access_token,
    [irbProp_('EXPIRES', cab)]: String(Date.now() + (Number(res.expires_in) || 86400) * 1000),
    [irbProp_('REFRESH', cab)]: res.refresh_token || refresh || '',
  });
  return res.access_token;
}

function irbOauth_(path, form) {
  const resp = UrlFetchApp.fetch(IRB_API + path, { method: 'post', payload: form, muteHttpExceptions: true });
  try { return JSON.parse(resp.getContentText() || '{}'); } catch (e) { return { error: resp.getContentText() }; }
}

function irbSaveToken_(cab, token) {
  const p = PropertiesService.getScriptProperties();
  p.setProperties({ [irbProp_('TOKEN', cab)]: token, [irbProp_('EXPIRES', cab)]: String(Date.now() + 100 * 365 * IRB_DAY_MS) });
  p.deleteProperty(irbProp_('REFRESH', cab));
}

function irbSaveCreds_(cab, clientId, secret) {
  const p = PropertiesService.getScriptProperties();
  p.setProperties({ [irbProp_('CLIENT_ID', cab)]: clientId, [irbProp_('CLIENT_SECRET', cab)]: secret });
  ['TOKEN', 'EXPIRES', 'REFRESH'].forEach(function (k) { p.deleteProperty(irbProp_(k, cab)); });
}

/** Скрывает длинные строки (токены, секреты) в сообщениях об ошибках. */
function irbMask_(text) { return String(text).slice(0, 500).replace(/[A-Za-z0-9_\-.]{20,}/g, '***'); }

function irbNum_(v) { const n = Number(v); return isFinite(n) ? n : 0; }
