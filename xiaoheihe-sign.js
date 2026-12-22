// 小黑盒自动签到（Loon）
// 原理：小黑盒签到接口 /task/sign_v3/sign 只接受 App 端原生签名请求，
// 网页端签名打不通。所以本脚本走「捕获 + 重放」：
//   1) 你打开小黑盒 App 时，脚本捕获 App 自己发出的签到请求（URL+请求头）存本地；
//   2) 每天定时先查任务列表确认今天签没签，没签就重放捕获的签到请求；
//   3) 重放失败（签名过期等）发通知提醒你打开 App，打开即自动签到并刷新捕获。
// 凭据只存 Loon 本地 persistentStore，只发往 api.xiaoheihe.cn。

const KEY = "xiaoheihe_sign_capture_v1";
const TITLE = "小黑盒签到";

function notify(sub, body) {
  $notification.post(TITLE, sub || "", body || "");
}

function load() {
  try { return JSON.parse($persistentStore.read(KEY) || "null"); } catch (e) { return null; }
}
function save(obj) { $persistentStore.write(JSON.stringify(obj), KEY); }

// ---------- 捕获模式：App 发出的请求经过 MITM 时触发 ----------
if (typeof $request !== "undefined" && $request && $request.url) {
  const url = $request.url;
  const headers = $request.headers || {};
  const prev = load() || {};
  if (url.includes("/task/sign_v3/sign")) {
    save({ signUrl: url, headers: headers, capturedAt: Date.now(),
           listUrl: prev.listUrl || null });
    console.log("[小黑盒] 已捕获签到请求模板");
  } else if (!prev.signUrl && (url.includes("/account/home") || url.includes("/task/list"))) {
    // 还没捕获到签到请求时，先存一份通用请求头兜底
    save({ signUrl: null, headers: headers, capturedAt: Date.now(), listUrl: url });
    console.log("[小黑盒] 已捕获请求头（待签到请求）");
  }
  $done({});
} else {
  // ---------- 定时模式 ----------
  const cap = load();
  if (!cap || !cap.headers) {
    notify("还没捕获到登录态", "先打开一次小黑盒 App，脚本会自动捕获，之后每天自动签到");
    $done();
  } else {
    run(cap);
  }
}

function req(opts) {
  return new Promise((resolve) => {
    $httpClient.get(opts, (err, resp, data) => resolve({ err, resp, data }));
  });
}

async function run(cap) {
  // 1) 查今日任务状态（网页端可读的任务列表接口）
  const listUrl = "https://api.xiaoheihe.cn/task/list_v2/?os_type=web&x_app=heybox_website";
  const list = await req({ url: listUrl, headers: cap.headers, timeout: 15 });
  let signed = null;
  try {
    const j = JSON.parse(list.data || "{}");
    const s = JSON.stringify(j);
    // 任务列表里签到任务状态字段各版本不一，用宽松匹配判断
    if (/"sign"[^}]*"(done|finished|completed)"/.test(s) || s.includes("今日已签到") || s.includes("已签到")) signed = true;
    else if (s.includes("未签到") || s.includes("去签到")) signed = false;
  } catch (e) {}

  if (signed === true) {
    notify("今日已签到", "不用管了");
    $done(); return;
  }

  // 2) 没签（或状态不明）→ 重放捕获的 App 签到请求
  if (!cap.signUrl) {
    notify("还没捕获到签到请求", "打开一次小黑盒 App 完成捕获，明天起自动签到");
    $done(); return;
  }
  const r = await req({ url: cap.signUrl, headers: cap.headers, timeout: 15 });
  let msg = "";
  try {
    const j = JSON.parse(r.data || "{}");
    msg = j.msg || j.message || (j.result && j.result.msg) || "";
    const ok = j.status === "ok" || (j.result && (j.result.state === "ok" || j.result.state === "ignore"));
    if (ok) { notify("签到成功", msg || "今日签到完成"); $done(); return; }
  } catch (e) {}
  notify("自动签到没成功", (msg || "签名可能已过期") + "，打开小黑盒 App 即可签到并刷新捕获");
  $done();
}
