/**
 * phone-push — ntfy 手机推送提醒插件（宿主端）
 *
 * 功能：
 *  - 后台任务结束 / 子代理结束 / 本轮运行失败 / 长对话回复完成 → 推送到手机；
 *  - 手机审批：权限请求推卡片到手机，点按钮或通知栏回复 y/n 直接决定放行与否，
 *    超时或停用时回落到电脑端原应答链；
 *  - notify_phone（手动推送）/ phone_push_toggle（聊天开关）两个模型工具；
 *  - 设置页「发送测试消息」一键自检全链路。
 *
 * 开关面板：设置弹层侧栏的独立「手机推送」页（client.js 注册到
 * settings.section 席位），读写官方设置服务的 'phone-push' 命名空间，
 * applies:'live'——改动热生效、持久化到 settings.yaml、无需重启。
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

export const name = 'phone-push';

/** ctx.timeout 来自 timer 混入；tools 是工具注册表。settings/webServer 为可选，走函数式注入。 */
export const inject = ['timer', 'tools'];

// 不设个人默认值：topic 是推送的"钥匙"，必须由使用者在自己的
// 用户层覆盖里显式配置；留空则推送停用并打印配置指引，
// 避免把陌生安装的通知发进别人的频道。
const DEFAULT_TOPIC = '';
const DEFAULT_SERVER = 'https://ntfy.sh';
const DEFAULT_TIMEOUT_MS = 20000;
const ROUTE_PATH = '/phone-push/api';
const TURN_DONE_MIN_MS = 3 * 60 * 1000; // 整轮超过 3 分钟才值得推

function msgOf(error) {
  return error && error.message ? error.message : String(error);
}

/** 加载 schemastery：优先裸说明符，失败则从正在运行的 dsh 入口锚定解析。 */
async function loadZ() {
  try {
    return (await import('@deepseek-ai/schemastery')).default;
  } catch {}
  try {
    const req = createRequire(process.argv[1] || import.meta.url);
    const resolved = req.resolve('@deepseek-ai/schemastery');
    return (await import(pathToFileURL(resolved).href)).default;
  } catch (error) {
    console.error('[phone-push] cannot load schemastery:', msgOf(error));
    return null;
  }
}

// @deepseek-ai/dsh-llm 的 createUserMessage：构造 agent.steer() 所需的 UserMessage。
let llmCache;
async function loadLlm() {
  if (llmCache) return llmCache;
  try {
    const req = createRequire(process.argv[1] || import.meta.url);
    const resolved = req.resolve('@deepseek-ai/dsh-llm');
    llmCache = await import(pathToFileURL(resolved).href);
    return llmCache;
  } catch (error) {
    console.error('[phone-push] cannot load dsh-llm:', msgOf(error));
    return null;
  }
}

/** 五个通知通道的唯一清单；HTTP 补丁白名单以此为准。 */
const CHANNEL_KEYS = ['job', 'subagent', 'turnError', 'turnDone', 'approval'];

function buildSchema(z, seed = {}) {
  return z.object({
    enabled: z.boolean().default(true),
    channels: z.object({
      job: z.boolean().default(true),
      subagent: z.boolean().default(true),
      turnError: z.boolean().default(true),
      turnDone: z.boolean().default(false),
      approval: z.boolean().default(true),
    }),
    // seed = 用户层 cordis.patch.yml 的同键值：作为本机出厂默认注入，
    // 设置页未改动时即生效（修复 publicBase/continueWaitSec 此前被忽略的问题）。
    approvalWaitSec: z.number().default(Number.isSafeInteger(seed.approvalWaitSec) && seed.approvalWaitSec >= 15 ? Math.min(seed.approvalWaitSec, 600) : 90), // 手机审批等待窗口；超时回落电脑端
    continueWaitSec: z.number().default(Number.isSafeInteger(seed.continueWaitSec) && seed.continueWaitSec >= 60 ? Math.min(seed.continueWaitSec, 3600) : 600), // 失败推送后允许点「继续」的窗口
    publicBase: z.string().default(typeof seed.publicBase === 'string' ? seed.publicBase.trim().replace(/\/+$/, '') : ''), // 手机侧可达的对外地址；空 = 沿用 server
    idle: z.object({
      enabled: z.boolean().default(true),
      seconds: z.number().default(120), // 此 schemastery 版本没有 .integer()
    }),
  });
}

const FALLBACK_STATE = {
  enabled: true,
  // 与 buildSchema 的默认值保持一致：仅 turnDone 出厂关闭。
  channels: Object.fromEntries(CHANNEL_KEYS.map((k) => [k, k !== 'turnDone'])),
  approvalWaitSec: 90,
  continueWaitSec: 600,
  publicBase: '',
  idle: { enabled: true, seconds: 120 },
};

const NODE_SCRIPT =
  "const u=process.argv[1];" +
  "fetch(u).then(async r=>{const t=await r.text();" +
  "console.log('HTTP '+r.status+' '+String(t).slice(0,180));" +
  "if(!r.ok)process.exit(1)" +
  "}).catch(e=>{console.error('ERR '+(e&&e.message||e));process.exit(1)})";

// 审批卡片专用发布器：POST JSON 才装得下 action 按钮定义（GET 的 URL 预算不够）。
// argv[1]=服务器根地址 argv[2]=base64url(JSON) —— 纯安全字符，免疫任何 argv 引号层。
const APPROVAL_PUSH_SCRIPT =
  "const [srv,enc]=process.argv.slice(1);const body=Buffer.from(enc||'','base64url').toString('utf8');" +
  "fetch(srv,{method:'POST',headers:{'Content-Type':'application/json'},body}).then(async r=>{const t=await r.text();" +
  "console.log('HTTP '+r.status+' '+String(t).slice(0,180));" +
  "if(!r.ok)process.exit(1)" +
  "}).catch(e=>{console.error('ERR '+(e&&e.message||e));process.exit(1)})";

// 手机审批轮询器：在 ntfy JSON 归档里找用户对审批卡的回应。
// 只认 event==='message' 且非本插件自发的卡片（标题以 🔐 开头），
// 回应以 y/yes/ok/同意/批准/允许 开头 → allow；n/no/拒绝/否 → deny；到点 → timeout。
// 卡片上的「允许/拒绝」按钮会向本频道发布 y / n 消息——轮询器按普通回复识别。
const APPROVAL_POLL_SCRIPT =
  "const [u,after,wait]=process.argv.slice(1);" +
  "const YES=/^(y|yes|ok|okay|同意|批准|允许)/i,NO=/^(n|no|拒绝|否|不)/i;" +
  "const deadline=Date.now()+(Number(wait)||90000);" +
  "let decision='';" +
  "(async()=>{" +
  "while(!decision && Date.now()<deadline){" +
  " try{const r=await fetch(u+'?poll=1&since='+after,{signal:AbortSignal.timeout(8000)});const t=await r.text();" +
  "  for(const line of t.split('\\n')){" +
  "   if(!line.trim())continue;" +
  "   try{const j=JSON.parse(line);" +
  "    if(j.event!=='message')continue;" +
  "    if(j.time<Number(after))continue;" + // 双保险：只认比卡片新的消息
  "    const isCard=typeof j.title==='string'&&j.title.indexOf('\\u{1F510}')===0;" +
  "    const m=String(j.message||'').trim();" +
  "    if(!m||isCard)continue;" +
  "    if(YES.test(m)){decision='allow';break}" +
  "    if(NO.test(m)){decision='deny';break}" +
  "   }catch{}" +
  "  }" +
  " }catch(e){}" +
  " if(!decision) await new Promise(r=>setTimeout(r,4000));" +
  "}" +
  "if(!decision) decision='timeout';" +
  "console.log('DECISION '+decision);" +
  // 统一出口：Windows 管道异步缓冲下，循环内 process.exit 会把未刷新的
  // DECISION 行连同进程一起蒸发；等 800ms 刷净再退。
  "await new Promise(r=>setTimeout(r,800));" +
  "process.exit(0)" +
  "})().catch(function(){process.exit(1)})";

// 失败「继续」轮询器：结构与审批轮询器一致，只认 c/继续/continue 开头的回复；
// 卡片上的「▶️ 继续任务」按钮发布的正是 'c' 消息。
const CONTINUE_POLL_SCRIPT =
  "const [u,after,wait]=process.argv.slice(1);" +
  "const GO=/^(c|continue|继续)/i;" +
  "const deadline=Date.now()+(Number(wait)||600000);" +
  "let decision='';" +
  "(async()=>{" +
  "while(!decision && Date.now()<deadline){" +
  " try{const r=await fetch(u+'?poll=1&since='+after,{signal:AbortSignal.timeout(8000)});const t=await r.text();" +
  "  for(const line of t.split('\\n')){" +
  "   if(!line.trim())continue;" +
  "   try{const j=JSON.parse(line);" +
  "    if(j.event!=='message')continue;" +
  "    if(j.time<Number(after))continue;" +
  "    const isCard=typeof j.title==='string'&&(j.title.indexOf('\\u{1F510}')===0||j.title.indexOf('\\u274C')===0||j.title.indexOf('\\u25B6\\uFE0F')===0);" +
  "    const m=String(j.message||'').trim();" +
  "    if(!m||isCard)continue;" +
  "    if(GO.test(m)){decision='continue';break}" +
  "   }catch{}" +
  "  }" +
  " }catch(e){}" +
  " if(!decision) await new Promise(r=>setTimeout(r,4000));" +
  "}" +
  "if(!decision) decision='timeout';" +
  "console.log('DECISION '+decision);" +
  "await new Promise(r=>setTimeout(r,800));" +
  "process.exit(0)" +
  "})().catch(function(){process.exit(1)})";

function clip(text, max) {
  text = String(text == null ? '' : text);
  return text.length > max ? text.slice(0, max) + '...' : text;
}

// 卡片按钮的对外基地址：优先 publicBase（手机可达），否则沿用发布地址。
function phoneActionBase(st, publishBase) {
  let pb = '';
  try { pb = String((st || {}).publicBase || '').trim().replace(/\/+$/, ''); } catch {}
  return pb || publishBase;
}

/**
 * 按「URL 编码后」的预算截断文本：中文经 encodeURIComponent 膨胀约 9 倍，
 * 按字符数截断可能造出数 KB 的 URL 被 ntfy 拒收。逐字符累计编码成本，
 * 超预算即截断并加省略号。
 */
function clipForUrl(text, encodedBudget) {
  text = String(text == null ? '' : text);
  let used = 0;
  let out = '';
  for (const ch of text) {
    const cost = encodeURIComponent(ch).length;
    if (used + cost > encodedBudget) {
      out += '...';
      break;
    }
    out += ch;
    used += cost;
  }
  return out;
}

function buildUrl(server, topic, title, message, priority, tags) {
  const parts = [];
  // GET 发布走 URL 传参；title/message 各留独立编码预算，保证总 URL 可控。
  if (title) parts.push('title=' + encodeURIComponent(clipForUrl(title, 200)));
  if (message) parts.push('message=' + encodeURIComponent(clipForUrl(message, 1200)));
  parts.push('priority=' + encodeURIComponent(priority || 'default'));
  if (tags && tags.length > 0) parts.push('tags=' + encodeURIComponent(tags.join(',')));
  return server.replace(/\/+$/, '') + '/' + encodeURIComponent(topic) + '/publish?' + parts.join('&');
}

/**
 * 等待子进程结束，超过 ms 毫秒则终止之并抛出超时错误；
 * 正常结束返回 { value: doneInfo }。push 与审批轮询共用。
 */
async function waitDone(ctx, handle, ms, timeoutMessage) {
  const timer = ctx.timeout(ms);
  timer.catch(() => {});
  const raced = timer.then(() => {
    try { handle.terminate(); } catch {}
    throw new Error(timeoutMessage);
  });
  raced.catch(() => {});
  return await Promise.race([
    handle.done.then((value) => ({ value })),
    raced,
  ]);
}

/** 读取子进程捕获缓冲：stdout 优先、stderr 兜底，均裁剪首尾空白。 */
function collectedText(handle) {
  let out = '';
  let err = '';
  try {
    if (handle.collected && handle.collected.stdout) out = String(handle.collected.stdout.readFrom(0).text || '');
    if (handle.collected && handle.collected.stderr) err = String(handle.collected.stderr.readFrom(0).text || '');
  } catch {}
  out = out.trim();
  err = err.trim();
  return { out, err, best: out || err };
}

/** 从 assistant/message 会话事件中抽取纯文本（拼接全部 text 块）。 */
function extractReplyText(data) {
  try {
    const blocks = data && data.message && data.message.content;
    if (!Array.isArray(blocks)) return '';
    let text = '';
    for (const b of blocks) {
      if (b && b.type === 'text' && typeof b.text === 'string') text += (text ? '\n' : '') + b.text;
    }
    return text;
  } catch {
    return '';
  }
}

/**
 * 主要结论句：从回复尾部向前找第一条「像正文」的行——跳过表格、代码块、
 * 标题与引用，剥掉列表符和加粗记号；找不到就返回空串（推送退回原话术）。
 */
function conclusionLine(text, maxChars) {
  // 先整体剥掉成对代码围栏，避免围栏内的代码行被误当结论。
  const cleaned = String(text || '').replace(/```[\s\S]*?```/g, '\n');
  const lines = cleaned.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let line = lines[i].trim();
    if (line.length < 8 || line.length > 160) continue;
    if (/^(```|\||#|>)/.test(line)) continue;
    line = line.replace(/^[-*]\s+/, '').replace(/\*\*/g, '');
    if (line.length < 6) continue;
    return clip(line, maxChars);
  }
  return '';
}

function responseJson(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(value));
}

function requestError(res, status, code, message) {
  responseJson(res, status, { ok: false, code, message });
}

const LOCAL_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * 同源校验：Host 必须是本机回环地址（防 DNS rebinding 与非本机直连）；
 * 浏览器发起的 POST 还会带 Origin，额外要求其 host 与请求 host 一致。
 * curl 等非浏览器客户端不带 Origin，仅由 Host 白名单约束。
 */
function sameOriginPost(req) {
  const host = String(req.headers.host || '');
  if (!LOCAL_HOST_RE.test(host)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function readJson(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 16384) {
        rejectPromise(new RangeError('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolvePromise(body.length > 0 ? JSON.parse(body) : {});
      } catch (error) {
        rejectPromise(error);
      }
    });
    req.on('error', rejectPromise);
  });
}

/** 插件入口。 */
export function apply(ctx, config) {
  const server = typeof config?.server === 'string' && config.server.length > 0 ? config.server : DEFAULT_SERVER;
  const topic = typeof config?.topic === 'string' && config.topic.length > 0 ? config.topic : DEFAULT_TOPIC;
  const timeoutMs = Number.isSafeInteger(config?.timeoutMs) && config.timeoutMs > 0 ? config.timeoutMs : DEFAULT_TIMEOUT_MS;
  if (!topic) {
    console.log('[phone-push] 未配置 ntfy topic，推送已停用。请在用户层 cordis.patch.yml 里用 - id: phone-push / config: topic 覆盖，并在手机 ntfy App 订阅同名频道。');
  }

  // 官方设置命名空间：设置页卡片与持久化都依赖它。
  // inject 本身就会等服务就绪，不设超时兜底——超时只会制造"冷启动慢→永久降级"的新失败模式；
  // 服务真的缺席时 Promise 挂起也无妨（等同无卡片运行），HTTP 写接口仅会在 bootstrap 进行中短暂等待。
  let settingsHandle = null;
  const ready = new Promise((resolveReady) => {
    if (typeof ctx.inject !== 'function') {
      console.log('[phone-push] no inject capability; running with defaults');
      resolveReady(null);
      return;
    }
    ctx.inject(['settings'], (scope) => {
      (async () => {
        try {
          if (scope && scope.settings) {
            const z = await loadZ();
            if (z) {
              settingsHandle = scope.settings.register('phone-push', buildSchema(z, config || {}), { applies: 'live' });
              console.log('[phone-push] settings namespace registered');
            } else {
              console.log('[phone-push] schemastery unavailable; running with defaults (no settings card)');
            }
          } else {
            console.log('[phone-push] settings service absent; running with defaults');
          }
        } catch (error) {
          console.error('[phone-push] settings bootstrap failed:', msgOf(error));
        } finally {
          resolveReady(settingsHandle);
        }
      })();
    });
  });

  /** 当前生效配置（命名空间未就绪时回退默认值）。 */
  function st() {
    if (settingsHandle) {
      try { return settingsHandle.get(); } catch {}
    }
    return FALLBACK_STATE;
  }

  /** 当前配置的对外视图（HTTP GET/POST 响应共用）。 */
  function stateView() {
    const s = st();
    return {
      ok: true,
      enabled: !!s.enabled,
      channels: { ...(s.channels || {}) },
      idle: { ...(s.idle || {}) },
      approvalWaitSec: Number.isSafeInteger(s.approvalWaitSec) ? s.approvalWaitSec : 90,
      continueWaitSec: Number.isSafeInteger(s.continueWaitSec) ? s.continueWaitSec : 600,
      publicBase: typeof s.publicBase === 'string' ? s.publicBase : '',
    };
  }

  // 最近一次用户输入（进入本轮）的时间；0 = 本次启动后还没有对话。
  let lastUserInputAt = 0;
  // 正在运行中的 agent → 开始时间（用于"回复完成"推送）。
  const runningSince = new WeakMap();

  async function push(title, message, priority, tags, cwdHint) {
    if (!topic) return { ok: false, error: 'ntfy topic 未配置（见启动日志的配置指引）' };
    if (!st().enabled) return { ok: false, error: 'phone-push 已在设置页停用' };
    const subprocess = ctx.get('subprocess');
    if (subprocess === undefined || typeof subprocess.spawn !== 'function') {
      return { ok: false, error: 'subprocess service unavailable' };
    }
    let nodePath;
    try {
      nodePath = await subprocess.resolveExecutable('node');
    } catch (error) {
      return { ok: false, error: 'cannot resolve node executable: ' + msgOf(error) };
    }
    const policy = ctx.get('sandboxPolicy');
    const cwd = cwdHint || (policy && policy.workspaceRoot) || undefined;
    const url = buildUrl(server, topic, title, message, priority, tags);
    let handle;
    try {
      handle = subprocess.spawn({
        argv: [nodePath, '-e', NODE_SCRIPT, url],
        ...(cwd !== undefined ? { cwd } : {}),
        stdio: {
          stdin: 'ignore',
          stdout: { maxBytes: 4096 },
          stderr: { maxBytes: 4096 },
        },
        graceMs: 2000,
      });
    } catch (error) {
      return { ok: false, error: 'spawn failed: ' + msgOf(error) };
    }

    let outcome;
    try {
      outcome = await waitDone(ctx, handle, timeoutMs, 'phone-push timed out after ' + timeoutMs + 'ms');
    } catch (error) {
      return { ok: false, error: msgOf(error) };
    }

    const done = outcome.value || {};
    const exitCode = done.exitCode !== undefined ? done.exitCode : (done.code !== undefined ? done.code : -1);
    const captured = collectedText(handle);
    console.log('[phone-push]', exitCode === 0 ? 'sent' : 'FAILED', 'exitCode=' + exitCode, clip(captured.best, 200));
    if (exitCode === 0) return { ok: true, detail: clip(captured.best, 300) };
    return { ok: false, error: 'exit code ' + exitCode + ': ' + clip(captured.best, 220) };
  }

  // ── 审批卡片：POST JSON 发布，附一键 ✅允许 / ❌拒绝 按钮 ───────────────────
  // 按钮点击 = ntfy 向本频道发布一条 y / n 消息；轮询器按普通回复识别，
  // 与手打输入殊途同归。卡片发送失败时返回 false，调用方立即回落电脑端。
  // 载荷经 base64url 穿管：纯 [A-Za-z0-9-_] 对任何 argv 引号/转义层都免疫。
  function b64urlUtf8(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).split('+').join('-').split('/').join('_');
  }
  async function pushApprovalCard(title, message, opts = {}) {
    const publishBase = server.replace(/\/+$/, ''); // 发布走本机/内网：零外部依赖
    const actionBase = phoneActionBase(st(), publishBase); // 按钮指向手机可达的对外地址
    const payload = {
      topic,
      title,
      message,
      priority: 4, // high；此 ntfy 的 root JSON API 只认数字优先级，字符串会 400
      tags: opts.tags || ['bell'],
      actions: opts.actions || [
        { action: 'http', label: '✅ 允许', url: actionBase + '/' + encodeURIComponent(topic) + '/publish?message=y', clear: true },
        { action: 'http', label: '❌ 拒绝', url: actionBase + '/' + encodeURIComponent(topic) + '/publish?message=n', clear: true },
      ],
    };
    const bodyStr = JSON.stringify(payload);
    // 直连优先：宿主进程原生 fetch，零子进程 → 零引号层 → 零损耗
    if (typeof fetch === 'function') {
      try {
        const r = await fetch(publishBase, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr });
        const t = await r.text();
        console.log('[phone-push] approval card direct', r.status, clip(t, 120));
        if (r.ok) return true;
        console.error('[phone-push] direct publish rejected; falling back to subprocess');
      } catch (error) {
        console.error('[phone-push] direct fetch failed:', msgOf(error), '; falling back to subprocess');
      }
    }
    // 回落：子进程 base64url 穿管（历史路径）
    const subprocess = ctx.get('subprocess');
    if (subprocess === undefined || typeof subprocess.spawn !== 'function') return false;
    let nodePath;
    try {
      nodePath = await subprocess.resolveExecutable('node');
    } catch (error) {
      console.error('[phone-push] cannot resolve node for approval card:', msgOf(error));
      return false;
    }
    let handle;
    try {
      handle = subprocess.spawn({
        argv: [nodePath, '-e', APPROVAL_PUSH_SCRIPT, publishBase, b64urlUtf8(JSON.stringify(payload))],
        stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 4096 } },
        graceMs: 20000,
      });
    } catch (error) {
      console.error('[phone-push] approval card spawn failed:', msgOf(error));
      return false;
    }
    try {
      const outcome = await waitDone(ctx, handle, timeoutMs, 'approval card timed out');
      const done = outcome.value || {};
      const code = done.exitCode !== undefined ? done.exitCode : (done.code !== undefined ? done.code : -1);
      const captured = collectedText(handle);
      console.log('[phone-push] approval card', code === 0 ? 'sent' : 'FAILED', clip(captured.best, 160));
      return code === 0;
    } catch (error) {
      console.error('[phone-push] approval card FAILED:', msgOf(error));
      return false;
    }
  }

  function notify(title, message, good, channel) {
    const ch = String(channel || 'manual');
    const s = st();
    if (!s.enabled) return;
    if (s.channels && s.channels[ch] === false) {
      console.log('[phone-push] skipped (channel "' + ch + '" off): ' + clip(title, 60));
      return;
    }
    // 空闲判定：手动推送与本轮失败永远放行；环境类推送在你刚互动过时静音。
    const ambient = ch === 'job' || ch === 'subagent' || ch === 'turnDone';
    if (ambient && s.idle && s.idle.enabled !== false && lastUserInputAt > 0) {
      const gap = Date.now() - lastUserInputAt;
      if (gap < (s.idle.seconds || 120) * 1000) {
        console.log('[phone-push] skipped (user active ' + Math.round(gap / 1000) + 's ago): ' + clip(title, 60));
        return;
      }
    }
    void push(
      title,
      message,
      good ? 'default' : 'high',
      [good ? 'white_check_mark' : 'bell'],
    ).catch((error) => console.error('[phone-push] notify rejected:', msgOf(error)));
  }

  // ── 设置页 HTTP 接口（GET 读状态 / POST 部分更新或测试）────────────────────
  ctx.inject?.(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const dispose = webCtx.webServer.register({
        kind: 'exact',
        path: ROUTE_PATH,
        handler: async (req, res) => {
          if (req.method === 'GET') {
            responseJson(res, 200, stateView());
            return;
          }
          if (req.method !== 'POST') {
            res.setHeader('Allow', 'GET, POST');
            requestError(res, 405, 'method-not-allowed', 'Use GET or POST');
            return;
          }
          if (!sameOriginPost(req)) {
            requestError(res, 403, 'origin-rejected', 'The request must originate from this DSH Web application');
            return;
          }
          let parsed;
          try {
            parsed = await readJson(req);
          } catch (error) {
            requestError(res, 400, 'invalid-request', msgOf(error));
            return;
          }
          // 「发送测试消息」：走完整 push 管线（仍受总闸/topic 约束），
          // 但绕过空闲与通道开关——它本来就是手动诊断动作。
          if (parsed.test === true) {
            const r = await push('🧪 插件体检', '测试消息：收到即证明 配置→服务器→手机 全链路畅通 ✓', 'high', ['white_check_mark']);
            console.log('[phone-push] test push from settings page:', r.ok ? 'sent' : 'FAILED');
            responseJson(res, 200, { ok: true, test: r });
            return;
          }
          await ready;
          if (!settingsHandle) {
            requestError(res, 503, 'settings-unavailable', 'settings namespace not ready');
            return;
          }
          // 收敛为合法补丁：{enabled?, channels?, approvalWaitSec?, idle?}
          const patch = {};
          if (typeof parsed.enabled === 'boolean') patch.enabled = parsed.enabled;
          if (parsed.channels && typeof parsed.channels === 'object' && !Array.isArray(parsed.channels)) {
            const c = {};
            for (const key of CHANNEL_KEYS) {
              if (typeof parsed.channels[key] === 'boolean') c[key] = parsed.channels[key];
            }
            if (Object.keys(c).length > 0) patch.channels = c;
          }
          if (Number.isSafeInteger(parsed.approvalWaitSec) && parsed.approvalWaitSec >= 15 && parsed.approvalWaitSec <= 600) {
            patch.approvalWaitSec = parsed.approvalWaitSec;
          }
          if (Number.isSafeInteger(parsed.continueWaitSec) && parsed.continueWaitSec >= 60 && parsed.continueWaitSec <= 3600) {
            patch.continueWaitSec = parsed.continueWaitSec;
          }
          if (typeof parsed.publicBase === 'string') {
            const pb = parsed.publicBase.trim().replace(/\/+$/, '');
            if (pb.length <= 200) patch.publicBase = pb;
          }
          if (parsed.idle && typeof parsed.idle === 'object' && !Array.isArray(parsed.idle)) {
            const g = {};
            if (typeof parsed.idle.enabled === 'boolean') g.enabled = parsed.idle.enabled;
            if (Number.isSafeInteger(parsed.idle.seconds) && parsed.idle.seconds >= 30 && parsed.idle.seconds <= 3600) {
              g.seconds = parsed.idle.seconds;
            }
            if (Object.keys(g).length > 0) patch.idle = g;
          }
          try {
            await settingsHandle.update(patch);
          } catch (error) {
            requestError(res, 409, 'settings-rejected', msgOf(error));
            return;
          }
          console.log('[phone-push] settings updated via page: ' + JSON.stringify(st()));
          responseJson(res, 200, stateView());
        },
      });
      return dispose;
    }, 'phone-push: api route');
  });

  // ── 后台任务完成监听 ─────────────────────────────────────────────────────
  const jobs = ctx.get('jobs');
  if (jobs !== undefined && typeof jobs.onJobDone === 'function') {
    ctx.effect(() => jobs.onJobDone((snapshot) => {
      try {
        const label = snapshot.label || snapshot.kind || snapshot.id;
        const status = String(snapshot.status);
        const good = status === 'completed';
        const lines = [
          'id: ' + String(snapshot.id) + '  kind: ' + String(snapshot.kind),
          'status: ' + status,
        ];
        if (snapshot.detail) lines.push(clip(snapshot.detail, 300));
        notify(
          (good ? '✅ 后台任务完成: ' : '⚠️ 后台任务结束: ') + clip(label, 80),
          lines.join('\n'),
          good,
          'job',
        );
      } catch (error) {
        console.error('[phone-push] job-done handler error:', String(error));
      }
    }));
    console.log('[phone-push] watching background jobs');
  } else {
    console.log('[phone-push] jobs service unavailable; job notifications disabled');
  }

  // ── 子代理生命周期监听 ───────────────────────────────────────────────────
  ctx.on('subagent/end', (info) => {
    try {
      const reason = String(info.stopReason || 'unknown');
      const good = reason === 'completed';
      notify(
        (good ? '🤖 子代理完成 (' : '🤖 子代理结束 (') + reason + ')',
        'provider: ' + String(info.provider || '?') + '\nid: ' + String(info.id || '?'),
        good,
        'subagent',
      );
    } catch (error) {
      console.error('[phone-push] subagent-end handler error:', String(error));
    }
  });
  console.log('[phone-push] watching subagent lifecycle');

  // ── 本轮运行失败监听（agent/error：一步或一轮出错）────────────────────────
  // 30 秒去抖是「跨会话共享配额」：错误风暴时每 30 秒至多推一条，
  // 无论来自哪个会话——宁可少推，不轰炸。
  let lastTurnErrorPushAt = 0;
  // 失败后装填的「继续」遥控器：{ sessionId, expireAt, steer(text) }；单槽，新失败覆盖旧失败。
  let continueArmed = null;
  ctx.on('agent/error', async (payload) => {
    try {
      const now = Date.now();
      if (now - lastTurnErrorPushAt < 30000) return;
      lastTurnErrorPushAt = now;
      const st0 = st();
      if (!st0.enabled || (st0.channels && st0.channels.turnError === false)) return;
      const agent = payload.agent;
      let sessionId = '?';
      try { sessionId = String(agent?.session?.header?.id || agent?.id || '?'); } catch {}
      const turn = payload.turn !== undefined ? String(payload.turn) : '?';
      const step = payload.step !== undefined ? String(payload.step) : '?';
      const err = clip(msgOf(payload.error), 260);
      const canSteer = !!(agent && typeof agent.steer === 'function');
      const waitSec = Number.isSafeInteger(st0.continueWaitSec) && st0.continueWaitSec >= 60
        ? Math.min(st0.continueWaitSec, 3600)
        : 600;
      const base = server.replace(/\/+$/, '');
      const actionBase2 = phoneActionBase(st0, base);
      const actions = canSteer
        ? [{ action: 'http', label: '▶️ 继续任务', url: actionBase2 + '/' + encodeURIComponent(topic) + '/publish?message=c', clear: true }]
        : [];
      const hint = actions.length
        ? '\n点「▶️ 继续任务」从失败处接着跑（' + Math.round(waitSec / 60) + ' 分钟内有效）'
        : '';
      const cardOk = await pushApprovalCard(
        '❌ 本轮运行失败 (turn ' + turn + ' / step ' + step + ')',
        'session: ' + sessionId + '\nerror: ' + err + hint,
        { tags: ['rotating_light'], actions },
      );
      if (!cardOk || !actions.length) return;
      const llm = await loadLlm();
      if (!llm || typeof llm.createUserMessage !== 'function' || typeof agent.steer !== 'function') return;
      continueArmed = {
        sessionId,
        expireAt: Date.now() + waitSec * 1000,
        steer(text) {
          agent.steer(llm.createUserMessage({
            content: [{ type: 'text', text }],
            source: { kind: 'plugin', plugin: 'phone-push' },
          }));
        },
      };
      // 轮询手机上的「继续」指令（按钮发布 'c'；手打 继续/continue 同样有效）
      const subprocess = ctx.get('subprocess');
      if (subprocess === undefined || typeof subprocess.spawn !== 'function') return;
      const nodePath = await subprocess.resolveExecutable('node');
      const pollUrl = base + '/' + encodeURIComponent(topic) + '/json';
      const after = Math.floor(Date.now() / 1000) - 5; // 回拨 5s 抵消时钟偏差
      const waitMs = waitSec * 1000;
      try {
        const handle = subprocess.spawn({
          argv: [nodePath, '-e', CONTINUE_POLL_SCRIPT, pollUrl, String(after), String(waitMs)],
          stdio: { stdin: 'ignore', stdout: { maxBytes: 4096 }, stderr: { maxBytes: 2048 } },
          graceMs: waitMs + 45000, // 必须盖过整个等待窗口
        });
        const outcome = await waitDone(ctx, handle, waitMs + 15000, 'continue poll timed out');
        const done = outcome.value || {};
        const code = done.exitCode !== undefined ? done.exitCode : (done.code !== undefined ? done.code : -1);
        const answer = collectedText(handle).best;
        console.log('[phone-push] continue poll:', code === 0 ? answer : 'FAILED ' + clip(answer, 120));
        const armed = continueArmed;
        continueArmed = null;
        if (code === 0 && armed && armed.sessionId === sessionId && Date.now() < armed.expireAt && /continue/.test(answer)) {
          try {
            armed.steer('上一轮在 turn ' + turn + ' / step ' + step + ' 失败（' + clip(err, 120) + '）。请从失败处继续完成任务，先简述恢复思路再动手。');
            console.log('[phone-push] continue steered into session ' + sessionId);
          } catch (e2) {
            console.error('[phone-push] steer failed:', msgOf(e2));
          }
        }
      } catch (error) {
        console.error('[phone-push] continue poll error:', msgOf(error));
      }
    } catch (error) {
      console.error('[phone-push] agent-error handler error:', msgOf(error));
    }
  });
  console.log('[phone-push] watching agent errors');

  // ── 手机审批（approval/request waterfall）────────────────────────────────
  // 拦截审批请求 → 推带按钮的卡片到手机 → 用户点按钮或回复 y/n：
  //   allow → 'allowed-once'；deny → 'rejected'；超时/停用/未配置 → next() 放行原应答链。
  // 与空闲判定无关（审批阻塞任务，等同 turnError 级别，永远推送）。
  let approvalPending = false; // 同一时刻只处理一个手机审批；并发请求直接放行电脑端。
  ctx.on('approval/request', async (req, next) => {
    try {
      if (!topic) return next();
      const s = st();
      if (!s.enabled || (s.channels && s.channels.approval === false)) return next();
      if (approvalPending) {
        console.log('[phone-push] approval: another ask is pending on the phone; falling through');
        return next();
      }
      approvalPending = true;
      try {
        const waitSec = Number.isSafeInteger(s.approvalWaitSec) && s.approvalWaitSec >= 15
          ? Math.min(s.approvalWaitSec, 600)
          : 90;
        const waitMs = waitSec * 1000;
        const tool = clip(String(req.toolName || 'unknown'), 60);
        const reason = clip(msgOf(req.reason ?? ''), 200);
        const after = Math.floor(Date.now() / 1000) - 5; // 回拨 5s 抵消时钟偏差
        const cardOk = await pushApprovalCard(
          '🔐 手机审批：' + tool,
          (reason ? reason + '\n' : '') + '点按钮或回复 y=允许，n=拒绝（' + waitSec + ' 秒内；超时转回电脑端）',
        );
        if (!cardOk) {
          console.log('[phone-push] approval card undelivered; falling through to desktop');
          return next();
        }
        const subprocess = ctx.get('subprocess');
        if (subprocess === undefined || typeof subprocess.spawn !== 'function') return next();
        const nodePath = await subprocess.resolveExecutable('node');
        const pollUrl = server.replace(/\/+$/, '') + '/' + encodeURIComponent(topic) + '/json';
        // graceMs 必须盖过整个等待窗口，否则长驻轮询子进程会被提前回收。
        const handle = subprocess.spawn({
          argv: [nodePath, '-e', APPROVAL_POLL_SCRIPT, pollUrl, String(after), String(waitMs)],
          stdio: { stdin: 'ignore', stdout: { maxBytes: 8192 }, stderr: { maxBytes: 4096 } },
          graceMs: waitMs + 45000,
        });
        // 外层比轮询器自身窗口再多给 15 秒，留出刷管道与读结果的余量。
        let outcome;
        try {
          outcome = await waitDone(ctx, handle, waitMs + 15000, 'phone-approval wait timed out');
        } catch {
          console.log('[phone-push] approval phone answer: timeout');
          return next();
        }
        void handle.terminate?.();
        const answer = collectedText(handle).best;
        console.log('[phone-push] approval phone answer:', clip(answer, 400));
        if (/DECISION allow/.test(answer)) return 'allowed-once';
        if (/DECISION deny/.test(answer)) return 'rejected';
        return next();
      } finally {
        approvalPending = false;
      }
    } catch (error) {
      console.error('[phone-push] approval handler error:', msgOf(error));
      return next();
    }
  });
  console.log('[phone-push] watching approval requests');

  // ── 用户输入时间戳（空闲判定的依据）────────────────────────────────────
  // 监听 inserted（新消息入队 = 用户刚发言）而非 claimed（消息被消费）：
  // claimed 对轮内 next-step 批次同样触发，会把长任务执行期误判为"用户在场"，
  // 恰好在人离开电脑等推送的场景把 job/subagent 推送静音。
  ctx.on('agent/inbox/inserted', () => {
    lastUserInputAt = Date.now();
  });

  // ── 记录每个会话最近一条助手回复（供"回复完成"推送附结论句）──────────────
  const lastReplyBySession = new Map();
  ctx.on('session/event', (subject, event) => {
    try {
      if (!event || event.type !== 'assistant/message') return;
      const sid = String(subject?.header?.id || subject?.id || '?');
      if (lastReplyBySession.size > 64) lastReplyBySession.clear(); // 简单防膨胀
      lastReplyBySession.set(sid, extractReplyText(event.data));
    } catch {}
  });

  // ── 长对话回复完成（turnDone 通道）───────────────────────────────────────
  ctx.on('agent/status', (payload) => {
    try {
      const agent = payload.agent;
      const status = String(payload.status);
      if (status === 'running') {
        runningSince.set(agent, Date.now());
        return;
      }
      if (status !== 'idle') return;
      const startedAt = runningSince.get(agent);
      if (startedAt === undefined) return;
      runningSince.delete(agent);
      const sid = String(agent?.session?.header?.id || agent?.id || '?');
      const lastReply = lastReplyBySession.get(sid) || '';
      lastReplyBySession.delete(sid);
      const duration = Date.now() - startedAt;
      if (duration < TURN_DONE_MIN_MS) return; // 短对话不值得推
      const minutes = Math.round(duration / 60000);
      const conclusion = conclusionLine(lastReply, 80);
      notify(
        '💬 回复完成 (' + minutes + ' 分钟长对话)',
        '这轮跑了 ' + minutes + ' 分钟。' + (conclusion ? '\n结论：' + conclusion : '回来看看吧。'),
        true,
        'turnDone',
      );
    } catch (error) {
      console.error('[phone-push] agent-status handler error:', String(error));
    }
  });
  console.log('[phone-push] watching long-turn completion');

  // ── 面向模型的手动推送工具 ───────────────────────────────────────────────
  ctx.tools.register({
    name: 'notify_phone',
    description: "Send a custom push notification to the user's phone via ntfy. Use it to remind the user about long-running tasks or when their attention is needed.",
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: 'Short notification title.' },
        message: { type: 'string', description: 'Optional notification body.' },
        priority: { type: 'string', description: 'ntfy priority: low, default, or high. Defaults to high.' },
      },
      required: ['title'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          detail: { type: 'string' },
          error: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: value && value.ok
          ? 'Push sent to phone.' + (value.detail ? ' [' + String(value.detail) + ']' : '')
          : 'Push failed: ' + String((value && value.error) || 'unknown error'),
      }],
    },
    async execute(args, exec) {
      const cwdHint = exec?.agent?.session?.header?.cwd;
      return await push(args.title, args.message || '', String(args.priority || 'high'), ['bell'], typeof cwdHint === 'string' ? cwdHint : undefined);
    },
  });

  // ── 自主开关工具：用户在聊天里说"开/关手机推送"时由模型调用 ───────────────
  ctx.tools.register({
    name: 'phone_push_toggle',
    description: "Enable or disable the phone-push notification feature. Call this when the user asks to turn phone push on or off (e.g. \"关掉手机推送\" / \"打开推送提醒\"). enabled=true turns it on, false turns it off.",
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        enabled: { type: 'boolean', description: 'true = enable phone push, false = disable it.' },
      },
      required: ['enabled'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          enabled: { type: 'boolean' },
          error: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (_args, value) => [{
        type: 'text',
        text: value && value.ok
          ? 'Phone push is now ' + (value.enabled ? 'ENABLED ✅' : 'DISABLED 🔇') + ' (hot-applied, no restart).'
          : 'Toggle failed: ' + String((value && value.error) || 'unknown error'),
      }],
    },
    async execute(args) {
      await ready;
      if (!settingsHandle) {
        return { ok: false, error: 'settings namespace not ready' };
      }
      try {
        await settingsHandle.update({ enabled: !!args.enabled });
      } catch (error) {
        return { ok: false, error: msgOf(error) };
      }
      const s = st();
      console.log('[phone-push] toggled via chat tool:', s.enabled ? 'enabled' : 'disabled');
      return { ok: true, enabled: !!s.enabled };
    },
  });

  console.log('[phone-push] ready; server=' + server + ' topic=' + topic);
}
