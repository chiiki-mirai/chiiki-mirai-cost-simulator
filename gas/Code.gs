/**
 * 地域みらい留学費用シミュレーター: 入力内容の記録用スクリプト
 *
 * 使い方(詳しくは README.md の「入力内容の記録」):
 *   1. 記録用のGoogleスプレッドシートを作り、[拡張機能] > [Apps Script] を開く
 *   2. このコードを貼り付けて保存する
 *   3. [デプロイ] > [新しいデプロイ] で「ウェブアプリ」を選び、
 *      実行するユーザー: 自分 / アクセスできるユーザー: 全員 にしてデプロイする
 *   4. 表示されたウェブアプリのURLを、シミュレーターの docs/config.js の logEndpoint に設定する
 *
 * シミュレーターからは、「毎月の概算費用を確認」ボタンが押されるたびに1行ずつ追記される。
 * 個人を特定できる情報(氏名・メールアドレスなど)は受け取らない。
 *
 * このURLはページのソースから誰でも分かるため、偽の記録を減らすよう次の条件で絞っている(2026-12-25):
 *   - 学校名が公開中の学校一覧(SCHOOLS_URL)にあるものだけ受け付ける
 *   - 合計金額は 0〜MAX_TOTAL の数字だけ受け付ける
 *   - 1分間に受け付ける件数を MAX_PER_MINUTE までにする
 * それでも完全には防げないので、記録の数字は利用状況の目安として扱う。
 */

const SHEET_NAME = '記録';
const HEADERS = [
  '受信日時', '種類', '居住地',
  '学校1', '交通手段1', '宿泊日数1',
  '学校2', '交通手段2', '宿泊日数2',
  '学校3', '交通手段3', '宿泊日数3',
  '最寄り空港', '帰省時期', '合計金額(円)', 'セッションID', 'ページ',
];
const TYPES = ['検討時', '留学後'];

// 公開ページの学校一覧。公開URLが変わったらここも直す
const SCHOOLS_URL = 'https://chiiki-mirai.github.io/chiiki-mirai-cost-simulator/data/schools.json';
const MAX_TOTAL = 500000;      // 合計金額として受け付ける上限(円)
const MAX_PER_MINUTE = 60;     // 1分間に受け付ける件数の上限

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!underRateLimit_()) return reply_(false);
    const data = JSON.parse(e.postData.contents);
    if (TYPES.indexOf(data.type) === -1) return reply_(false);

    const schools = Array.isArray(data.schools) ? data.schools.slice(0, 3) : [];
    const known = knownSchools_();
    if (known && !schools.every((s) => s && known[String(s.name)])) return reply_(false);
    const total = data.total === '' || data.total == null ? '' : Number(data.total);
    if (total !== '' && !(isFinite(total) && total >= 0 && total <= MAX_TOTAL)) return reply_(false);
    const schoolCols = [];
    for (let i = 0; i < 3; i++) {
      const s = schools[i] || {};
      schoolCols.push(clean_(s.name), clean_(s.mode), clean_(s.nights));
    }

    const sheet = getSheet_();
    sheet.appendRow([
      new Date(),
      clean_(data.type),
      clean_(data.home),
      ...schoolCols,
      clean_(data.airport),
      clean_(data.returns),
      total,
      clean_(data.session),
      clean_(data.page),
    ]);
    return reply_(true);
  } catch (err) {
    return reply_(false);
  } finally {
    lock.releaseLock();
  }
}

// 公開中の学校一覧から学校名の一覧を作る(6時間キャッシュ)。取得できないときは null を返し、学校名での絞り込みをしない
function knownSchools_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('schools');
  if (hit) return JSON.parse(hit);
  try {
    const res = UrlFetchApp.fetch(SCHOOLS_URL, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) return null;
    const map = {};
    JSON.parse(res.getContentText()).forEach((s) => { if (s && s.name) map[s.name] = 1; });
    cache.put('schools', JSON.stringify(map), 21600);
    return map;
  } catch (err) {
    return null;
  }
}

// 1分ごとに件数を数え、MAX_PER_MINUTE を超えたら受け付けない(doPost のロックの中で呼ぶ)
function underRateLimit_() {
  const cache = CacheService.getScriptCache();
  const key = 'n' + Math.floor(Date.now() / 60000);
  const n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), 120);
  return n <= MAX_PER_MINUTE;
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// 文字列を短く切り、数式として解釈されないようにする(=, +, -, @ で始まる値の先頭に ' を付ける)
function clean_(value) {
  if (value === undefined || value === null) return '';
  let s = String(value).slice(0, 100);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function reply_(ok) {
  return ContentService.createTextOutput(JSON.stringify({ ok: ok }))
    .setMimeType(ContentService.MimeType.JSON);
}
