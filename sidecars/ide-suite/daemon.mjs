#!/usr/bin/env node
/**
 * @fileoverview Antigravity IDE 插件 · 统一单进程守护内核 (`daemon.mjs`)
 *
 * 一次托管两大核心能力，彻底解决原桌面端插件在 IDE 中的全部兼容问题：
 * 1. 全量无损汉化（AI 侧边栏 + Agent Manager + Workbench 安全白名单 + 自动校验原生 NLS 缓存）；
 * 2. Nocturne Flux 墨曜流光 · IDE 专属深度适配美化（放行 extensionView=true iframe + 窄侧栏 CSS 修复 + Songti SC 宋体统一排版）。
 *
 * 关键可靠性设计：
 * - 永远只连接 ~/Library/Application Support/Antigravity IDE/DevToolsActivePort，绝不干扰桌面端 Antigravity.app；
 * - 单实例心跳租约锁（不粗暴 kill 旧进程）：若桌面端与 IDE 双开同时拉起本守护，第二个实例自动进入轻量待机模式，
 *   彻底根治双宿主 30 秒互杀重启风暴；
 * - 1.5s 源码/词典/配置防抖热重载，保存即无感生效；
 * - 关闭插件收到 SHUTDOWN_DISPOSE 时自动无痕卸载美化与汉化监听器并干净退出。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { ensureNativeNlsSynced } from './ide-nls-sync.mjs';

const require = createRequire(import.meta.url);
const SUITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(SUITE_DIR, '..', '..');
const FLUX_DIR = path.join(PLUGIN_ROOT, 'sidecars', 'nocturne-flux');

const { PORT_FILE } = require(path.join(FLUX_DIR, 'src/utils/fs-safe.cjs'));
const { listIdeTargets, CdpSession } = require(path.join(FLUX_DIR, 'src/cdp/transport.cjs'));
const {
  SETTING_BINDING,
  validateConfigEntry,
  createConfigStore,
} = require(path.join(FLUX_DIR, 'src/config/config.cjs'));
const { createFluxBuilder } = require(path.join(FLUX_DIR, 'src/builder.cjs'));
const {
  loadL10nDictionaries,
  getL10nSignature,
  buildAiL10nExpression,
  buildWorkbenchL10nExpression,
  REMOVE_L10N_EXPRESSION,
} = require(path.join(SUITE_DIR, 'ide-l10n.cjs'));

const DATA_DIR = String(process.env.AGY_IDE_PLUGIN_DATA || '').trim()
  ? path.resolve(String(process.env.AGY_IDE_PLUGIN_DATA).trim())
  : path.join(PLUGIN_ROOT, '.runtime-data');
const LOCK_FILE = path.join(DATA_DIR, '.antigravity-ide-plugin.lock.json');
const LOG_FILE = path.join(DATA_DIR, 'antigravity-ide-plugin.log');

const LEASE_TTL_MS = 14_000;
const HEARTBEAT_MS = 4_000;
const WATCH = process.argv.includes('--watch');
const MANAGED = process.argv.includes('--managed');
const REMOVE = process.argv.includes('--remove');

const CODE_EXT_RE = /\.(?:js|cjs|mjs|css|json)$/i;
const IGNORED_DIRS = new Set(['node_modules', '.git', 'test', 'tests', 'backup', '.runtime-data']);
const IGNORED_FILES = new Set(['config.json', 'ide-nocturne-flux-config.json', '.antigravity-ide-plugin.lock.json']);

const store = createConfigStore(FLUX_DIR);
const builder = createFluxBuilder(FLUX_DIR);

function ensureDataDir() {
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
}

function log(...args) {
  const line = `[AntigravityIDE-Plugin] ${args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`;
  console.error(line);
  if (WATCH) {
    try {
      ensureDataDir();
      fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${line}\n`, { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }
}

function readIdePort(portFile = PORT_FILE) {
  if (process.env.AG_IDE_CDP_PORT) {
    const p = parseInt(process.env.AG_IDE_CDP_PORT, 10);
    return Number.isInteger(p) && p > 0 ? p : null;
  }
  try {
    const first = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0].trim();
    const p = parseInt(first, 10);
    return Number.isInteger(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readLease() {
  try {
    if (!fs.existsSync(LOCK_FILE)) return null;
    return JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function tryAcquireOrRenewLease() {
  ensureDataDir();
  const cur = readLease();
  const now = Date.now();
  if (
    cur &&
    cur.pid !== process.pid &&
    isPidAlive(cur.pid) &&
    now - Number(cur.heartbeatAt || 0) < LEASE_TTL_MS
  ) {
    return false;
  }
  const payload = {
    pid: process.pid,
    heartbeatAt: now,
    startedAt: cur && cur.pid === process.pid ? cur.startedAt : now,
    script: path.resolve(fileURLToPath(import.meta.url)),
  };
  try {
    fs.writeFileSync(LOCK_FILE, JSON.stringify(payload) + '\n', { encoding: 'utf8', mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

function releaseLease() {
  try {
    const cur = readLease();
    if (cur && cur.pid === process.pid) {
      fs.unlinkSync(LOCK_FILE);
    }
  } catch {}
}

function computeSuiteCodeSig() {
  let count = 0;
  let maxMtime = 0;
  let totalSize = 0;
  const walk = (dir, depth = 0) => {
    if (depth > 4) return;
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of items) {
      const name = ent.name;
      if (ent.isDirectory()) {
        if (!IGNORED_DIRS.has(name) && !name.startsWith('.')) {
          walk(path.join(dir, name), depth + 1);
        }
        continue;
      }
      if (!ent.isFile() || IGNORED_FILES.has(name) || !CODE_EXT_RE.test(name)) continue;
      try {
        const st = fs.statSync(path.join(dir, name));
        count += 1;
        totalSize += st.size || 0;
        const mt = Math.floor(st.mtimeMs || 0);
        if (mt > maxMtime) maxMtime = mt;
      } catch {}
    }
  };
  walk(path.join(PLUGIN_ROOT, 'sidecars'), 0);
  return `${count}:${maxMtime}:${totalSize}`;
}

function buildPayloads(cfg) {
  const { aiDict, wbDict, templates } = loadL10nDictionaries();
  const l10nVer = `ide-l10n-${getL10nSignature()}`;
  return {
    flux: {
      core: builder.buildCoreExpression(cfg),
      workbench: builder.buildWorkbenchExpression(cfg),
      effortSlider: builder.buildEffortSliderExpression(cfg),
      visualAccents: builder.buildVisualAccentsExpression(cfg),
    },
    l10nAi: buildAiL10nExpression(aiDict, templates, l10nVer),
    l10nWorkbench: buildWorkbenchL10nExpression(wbDict, l10nVer),
    counts: {
      aiDict: Object.keys(aiDict).length,
      templates: templates.length,
      wbDict: Object.keys(wbDict).length,
    },
  };
}

function applySettingPayload(rawPayload) {
  let msg;
  try {
    msg = typeof rawPayload === 'string' ? JSON.parse(rawPayload) : rawPayload;
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;

  const patch = {};
  if (msg.patch && typeof msg.patch === 'object') {
    for (const [k, v] of Object.entries(msg.patch)) {
      if (validateConfigEntry(k, v)) patch[k] = v;
    }
  } else if (typeof msg.key === 'string' && validateConfigEntry(msg.key, msg.value)) {
    patch[msg.key] = msg.value;
  } else {
    for (const [k, v] of Object.entries(msg)) {
      if (validateConfigEntry(k, v)) patch[k] = v;
    }
  }
  if (Object.keys(patch).length === 0) return null;
  return store.writeConfig(patch, true);
}

async function registerScript(session, scriptIds, key, expr) {
  if (!scriptIds) return;
  if (scriptIds[key]) {
    await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptIds[key] }).catch(() => {});
    scriptIds[key] = null;
  }
  if (expr) {
    const added = await session.send('Page.addScriptToEvaluateOnNewDocument', { source: expr }).catch(() => null);
    if (added && added.identifier) scriptIds[key] = added.identifier;
  }
}

async function applyToAiSession(session, payloads, persistOnNewDoc = false, scriptIds = null) {
  const results = {};
  if (builder.TEARDOWNS.periodic3d) {
    await session.evaluate(builder.TEARDOWNS.periodic3d).catch(() => {});
  }

  for (const ch of ['core', 'workbench', 'effortSlider', 'visualAccents']) {
    const expr = payloads.flux[ch];
    if (persistOnNewDoc) await registerScript(session, scriptIds, ch, expr);
    if (expr) {
      results[ch] = await session.evaluate(expr).catch((err) => ({ ok: false, error: String(err?.message || err) }));
    } else if (builder.TEARDOWNS[ch]) {
      results[ch] = await session.evaluate(builder.TEARDOWNS[ch]).catch(() => ({ ok: false }));
    }
  }

  // 挂载 AI 全量无损汉化通道（在 Flux 之后，天然尊重 Flux 的 data-no-translate 保护标记）
  if (persistOnNewDoc) await registerScript(session, scriptIds, 'l10nAi', payloads.l10nAi);
  results.l10n = await session.evaluate(payloads.l10nAi).catch((err) => ({ ok: false, error: String(err?.message || err) }));
  return results;
}

async function applyToWorkbenchSession(session, payloads, persistOnNewDoc = false, scriptIds = null) {
  if (persistOnNewDoc) await registerScript(session, scriptIds, 'l10nWb', payloads.l10nWorkbench);
  const res = await session.evaluate(payloads.l10nWorkbench).catch((err) => ({ ok: false, error: String(err?.message || err) }));
  return { l10n: res };
}

async function applyToWebviewSession(session, payloads) {
  // Webview 仅做轻量安全汉化（跳过空白 iframe，不注册全屏美化）
  const res = await session.evaluate(payloads.l10nAi).catch((err) => ({ ok: false, error: String(err?.message || err) }));
  return { l10n: res };
}

export async function injectOnce() {
  store.ensureConfigExists();
  try {
    const nlsRes = ensureNativeNlsSynced();
    if (nlsRes.action === 'synced') {
      log(`原生核心 NLS 已自动同步完成 (${nlsRes.translated}/${nlsRes.total}, ${nlsRes.coverage}%)`);
    }
  } catch (err) {
    log('原生 NLS 检查警告:', String(err?.message || err));
  }

  const cfg = store.readConfig();
  const port = readIdePort();
  if (!port) {
    console.error(`[AntigravityIDE-Plugin] 未检测到 Antigravity IDE 调试端口 (${PORT_FILE})。`);
    process.exitCode = 1;
    return { ok: false, reason: 'no-port' };
  }

  const targets = await listIdeTargets(port);
  if (!targets.length) {
    log(`端口 ${port} 未找到可注入的 Antigravity IDE 目标。`);
    return { ok: false, reason: 'no-targets' };
  }

  const payloads = buildPayloads(cfg);
  const summary = [];

  for (const { kind, target } of targets) {
    let session = null;
    try {
      session = await CdpSession.connect(target.webSocketDebuggerUrl, 4000);
      await session.send('Runtime.enable').catch(() => {});
      const label = (target.title || target.url || '').slice(0, 56);
      if (kind === 'ai_ui') {
        const res = await applyToAiSession(session, payloads, false);
        log(`已注入 [AI 侧边栏/智能体] "${label}":`, {
          fluxCore: res.core?.status || res.core?.ok,
          workbenchEnh: res.workbench?.status || res.workbench?.reused || 'off',
          effortSlider: res.effortSlider?.status || res.effortSlider?.reused || 'off',
          visualAccents: res.visualAccents?.status || res.visualAccents?.reused || 'off',
          l10nTranslated: res.l10n?.translated ?? 0,
          l10nSkippedProse: res.l10n?.skippedProse ?? 0,
        });
        summary.push({ kind, label, res });
      } else if (kind === 'workbench') {
        const res = await applyToWorkbenchSession(session, payloads, false);
        log(`已注入 [IDE 主窗口安全白名单] "${label}": 补译 ${res.l10n?.translated ?? 0} 处`);
        summary.push({ kind, label, res });
      } else if (kind === 'webview' || kind === 'plugin_ui') {
        const res = await applyToWebviewSession(session, payloads);
        if ((res.l10n?.translated ?? 0) > 0) {
          log(`已注入 [${kind}] "${label}": 翻译 ${res.l10n?.translated ?? 0} 处`);
        }
        summary.push({ kind, label, res });
      }
    } catch (err) {
      log(`目标 ${kind} 注入失败: ${err?.message || err}`);
    } finally {
      try { session?.close(); } catch {}
    }
  }
  return { ok: true, port, count: summary.length, summary };
}

export async function removeAllFromIde() {
  const port = readIdePort();
  if (!port) return { ok: true, removed: 0 };
  const targets = await listIdeTargets(port);
  let removed = 0;
  for (const { kind, target } of targets) {
    let session = null;
    try {
      session = await CdpSession.connect(target.webSocketDebuggerUrl, 3000);
      await session.send('Runtime.enable').catch(() => {});
      if (kind === 'ai_ui') {
        await session.evaluate(builder.REMOVE_ALL_EXPRESSION).catch(() => {});
      }
      await session.evaluate(REMOVE_L10N_EXPRESSION).catch(() => {});
      removed += 1;
    } catch {} finally {
      try { session?.close(); } catch {}
    }
  }
  log(`已从 ${removed} 个 Antigravity IDE 目标无痕移除注入模块。`);
  return { ok: true, removed };
}

async function runWatcher() {
  store.ensureConfigExists();
  try { ensureNativeNlsSynced(); } catch {}

  let isLeader = tryAcquireOrRenewLease();
  let standbyLogged = false;
  if (!isLeader) {
    log(`检测到另一个 Antigravity IDE 插件守护正在运行 (PID ${readLease()?.pid})，本进程自动进入零冲突待机模式（不互杀）。`);
    standbyLogged = true;
  } else {
    log(`Antigravity IDE 插件统一守护已启动 (PID ${process.pid})，专连 Antigravity IDE 端口...`);
  }

  const entries = new Map(); // target.id -> { kind, session, scriptIds, title }
  let currentCfg = store.readConfig();
  let currentPayloads = buildPayloads(currentCfg);
  let shuttingDown = false;
  let lastCfgSig = '';
  let bootCodeSig = computeSuiteCodeSig();
  let pendingCodeSig = '';
  let pendingCodeAt = 0;
  let pollInFlight = false;
  let tick = 0;

  const updateCfgSig = () => {
    try {
      if (fs.existsSync(store.configFile)) {
        const st = fs.statSync(store.configFile);
        lastCfgSig = `${st.mtimeMs}:${st.size}`;
      }
    } catch {}
  };
  updateCfgSig();

  const syncAllEntries = async (fullRebuild = false) => {
    currentCfg = store.readConfig();
    if (fullRebuild) currentPayloads = buildPayloads(currentCfg);
    const refreshExpr = builder.buildConfigRefreshExpression(currentCfg);

    for (const entry of entries.values()) {
      if (entry.session.closed) continue;
      if (entry.kind === 'ai_ui') {
        if (fullRebuild) {
          await applyToAiSession(entry.session, currentPayloads, true, entry.scriptIds).catch(() => {});
        } else {
          await entry.session.evaluate(refreshExpr).catch(() => {});
        }
      } else if (entry.kind === 'workbench' && fullRebuild) {
        await applyToWorkbenchSession(entry.session, currentPayloads, true, entry.scriptIds).catch(() => {});
      }
    }
  };

  const attachTarget = async (kind, target) => {
    if (entries.has(target.id)) return;
    let session = null;
    try {
      session = await CdpSession.connect(target.webSocketDebuggerUrl, 4000);
      await session.send('Page.enable').catch(() => {});
      await session.send('Runtime.enable').catch(() => {});

      const scriptIds = {};
      const entry = { kind, session, scriptIds, title: target.title || target.url };
      entries.set(target.id, entry);
      session.onClose = () => { entries.delete(target.id); };

      if (kind === 'ai_ui') {
        await session.send('Runtime.addBinding', { name: SETTING_BINDING }).catch(() => {});
        session.on('Runtime.bindingCalled', (params) => {
          if (!params || params.name !== SETTING_BINDING) return;
          const next = applySettingPayload(params.payload);
          if (next) {
            currentCfg = next;
            updateCfgSig();
            currentPayloads = buildPayloads(currentCfg);
            syncAllEntries(true).catch(() => {});
          }
        });
        const res = await applyToAiSession(session, currentPayloads, true, scriptIds);
        log(`守护已挂载 [AI 界面] "${entry.title.slice(0, 48)}" -> flux:${res.core?.status || res.core?.ok}, zh:${res.l10n?.translated ?? 0}`);
      } else if (kind === 'workbench') {
        const res = await applyToWorkbenchSession(session, currentPayloads, true, scriptIds);
        log(`守护已挂载 [IDE 主窗口] "${entry.title.slice(0, 48)}" -> 安全补译:${res.l10n?.translated ?? 0}`);
      } else if (kind === 'webview' || kind === 'plugin_ui') {
        await applyToWebviewSession(session, currentPayloads);
      }
    } catch {
      try { session?.close(); } catch {}
    }
  };

  const cleanup = async (disposeDom = false) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(pollTimer);
    clearInterval(hbTimer);

    if (isLeader) {
      for (const entry of entries.values()) {
        if (!entry.session.closed) {
          for (const id of Object.values(entry.scriptIds || {})) {
            if (id) {
              await entry.session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }).catch(() => {});
            }
          }
          if (disposeDom) {
            if (entry.kind === 'ai_ui') {
              await entry.session.evaluate(builder.REMOVE_ALL_EXPRESSION).catch(() => {});
            }
            await entry.session.evaluate(REMOVE_L10N_EXPRESSION).catch(() => {});
          }
        }
        try { entry.session.close(); } catch {}
      }
      entries.clear();
      releaseLease();
    }
    log('Antigravity IDE 插件守护已安全退出。');
    process.exit(0);
  };

  const hbTimer = setInterval(() => {
    if (shuttingDown) return;
    if (isLeader) {
      if (!tryAcquireOrRenewLease()) {
        isLeader = false;
      }
    } else if (tryAcquireOrRenewLease()) {
      isLeader = true;
      standbyLogged = false;
      log(`原主守护已释放租约，当前进程 (PID ${process.pid}) 自动无缝接管 Antigravity IDE 守护。`);
    } else if (!standbyLogged) {
      standbyLogged = true;
    }
  }, HEARTBEAT_MS);
  hbTimer.unref?.();

  const poll = async () => {
    if (shuttingDown || pollInFlight || !isLeader) return;
    pollInFlight = true;
    try {
      // 1. 源码/词典热重载监测
      try {
        const curCodeSig = computeSuiteCodeSig();
        if (bootCodeSig && curCodeSig && curCodeSig !== bootCodeSig) {
          if (pendingCodeSig !== curCodeSig) {
            pendingCodeSig = curCodeSig;
            pendingCodeAt = Date.now();
          } else if (Date.now() - pendingCodeAt >= 450) {
            if (MANAGED) {
              log('检测到源码或词典更新，零闪白热重启守护以加载最新版本...');
              await cleanup(false);
              return;
            }
            bootCodeSig = curCodeSig;
            pendingCodeSig = '';
            log('检测到源码或词典更新，热同步至所有 IDE 窗口...');
            await syncAllEntries(true);
          }
        } else {
          pendingCodeSig = '';
        }
      } catch {}

      // 2. 外观配置变更监测
      try {
        if (fs.existsSync(store.configFile)) {
          const st = fs.statSync(store.configFile);
          const sig = `${st.mtimeMs}:${st.size}`;
          if (lastCfgSig && sig !== lastCfgSig) {
            lastCfgSig = sig;
            log('检测到 ide-nocturne-flux-config.json 变更，热同步至 IDE 界面...');
            await syncAllEntries(true);
          } else {
            lastCfgSig = sig;
          }
        }
      } catch {}

      // 3. 扫描 IDE 目标并自动挂载/补扫
      const port = readIdePort();
      if (!port) return;
      const targets = await listIdeTargets(port);
      const liveIds = new Set(targets.map((x) => x.target.id));
      for (const [id, entry] of entries.entries()) {
        if (!liveIds.has(id) || entry.session.closed) {
          try { entry.session.close(); } catch {}
          entries.delete(id);
        }
      }
      for (const { kind, target } of targets) {
        if (!entries.has(target.id)) {
          await attachTarget(kind, target);
        }
      }

      tick += 1;
      if (tick % 8 === 0) {
        for (const entry of entries.values()) {
          if (!entry.session.closed) {
            await entry.session.evaluate('window.__agyIdeZhWalk && window.__agyIdeZhWalk()').catch(() => {});
          }
        }
      }
    } catch {} finally {
      pollInFlight = false;
    }
  };

  const pollTimer = setInterval(poll, 1600);
  if (isLeader) await poll();

  process.on('SIGTERM', () => cleanup(false));
  process.on('SIGINT', () => cleanup(false));
  if (MANAGED && process.stdin) {
    let stdinBuf = '';
    process.stdin.on('data', (chunk) => {
      stdinBuf += String(chunk || '');
      if (stdinBuf.includes('SHUTDOWN_DISPOSE')) {
        cleanup(true);
      }
    });
    process.stdin.on('end', () => cleanup(false));
    process.stdin.resume();
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  if (REMOVE) {
    removeAllFromIde().catch((e) => { console.error(e); process.exit(1); });
  } else if (WATCH) {
    runWatcher().catch((e) => { console.error(e); process.exit(1); });
  } else {
    injectOnce().catch((e) => { console.error(e); process.exit(1); });
  }
}
