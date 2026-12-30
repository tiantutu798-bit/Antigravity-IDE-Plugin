/**
 * @fileoverview Antigravity IDE 原生 100% 核心 NLS 中文语言包校验、自动安装/同步与一键还原器。
 *
 * 功能：
 * 1. 检测当前已安装的 Antigravity IDE (2.10.0 / VS Code 1.107.0+) 的 commit、nls.keys.json 与 languagepacks.json；
 * 2. 若本地尚未生成 `antigravity-ide.language-pack-zh-hans-2.10.0`，自动发现用户本机已安装的
 *    `ms-ceintl.vscode-language-pack-zh-hans-*`（兼容 ~/.antigravity-ide/extensions 与 ~/.vscode/extensions），
 *    先备份原扩展与配置到插件 backup/ 目录，再合并内置 650 条补全与 aboutDetail 修复词条生成 100% 完整语言包；
 * 3. 零修改 /Applications/Antigravity IDE.app 任何文件，支持一键 restoreOriginalNls() 无痕还原。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SUITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(SUITE_DIR, '..', '..');
const PATCH_FILE = path.join(SUITE_DIR, 'data', 'nls-patch-zh.json');
const BACKUP_DIR = path.join(PLUGIN_ROOT, 'backup');

const EXT_ID = 'antigravity-ide.language-pack-zh-hans';
const EXT_VERSION = '2.10.0';
const EXT_FOLDER = `${EXT_ID}-${EXT_VERSION}`;

export function resolveIdePaths() {
  const home = os.homedir();
  const isMac = process.platform === 'darwin';
  const appSupport = isMac
    ? path.join(home, 'Library', 'Application Support', 'Antigravity IDE')
    : process.platform === 'win32'
    ? path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Antigravity IDE')
    : path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Antigravity IDE');
  const appRoot = isMac
    ? '/Applications/Antigravity IDE.app/Contents/Resources/app'
    : process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Antigravity IDE', 'resources', 'app')
    : '/usr/share/antigravity-ide/resources/app';
  const extRoot = path.join(home, '.antigravity-ide', 'extensions');
  const vscodeExtRoot = path.join(home, '.vscode', 'extensions');
  const argvFile = path.join(home, '.antigravity-ide', 'argv.json');
  return { appSupport, appRoot, extRoot, vscodeExtRoot, argvFile };
}

function readJson(p, fallback = null) {
  try {
    if (!fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function findOfficialZhPacks(dirs) {
  const found = [];
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('ms-ceintl.vscode-language-pack-zh-hans-')) {
          const full = path.join(dir, name);
          if (fs.existsSync(path.join(full, 'translations', 'main.i18n.json'))) {
            found.push(full);
          }
        }
      }
    } catch {}
  }
  return found;
}

export function checkNativeNlsStatus() {
  const { appSupport, appRoot, extRoot } = resolveIdePaths();
  const prod = readJson(path.join(appRoot, 'product.json'), {});
  const commit = prod.commit || '';
  const ideVersion = prod.ideVersion || '';
  const lp = readJson(path.join(appSupport, 'languagepacks.json'), {});
  const zh = lp['zh-cn'] || null;
  const extDir = path.join(extRoot, EXT_FOLDER);
  const expectedHash = crypto.createHash('md5').update(EXT_ID).update(EXT_VERSION).digest('hex');
  const clpMsgFile = zh && commit
    ? path.join(appSupport, 'clp', `${zh.hash}.zh-cn`, commit, 'nls.messages.json')
    : '';

  const installed = fs.existsSync(path.join(extDir, 'translations', 'main.i18n.json'));
  const activeInLp = Boolean(zh && zh.hash === expectedHash);
  const clpReady = Boolean(clpMsgFile && fs.existsSync(clpMsgFile));

  return {
    ideVersion,
    commit,
    installed,
    activeInLp,
    clpReady,
    ready: installed && activeInLp && clpReady,
    expectedHash,
    clpMsgFile,
    extDir,
  };
}

/**
 * 若扩展尚未安装或 clp 缓存缺失（例如首次安装或 IDE 升级 commit），自动构建/同步 100% 原生中文语言包。
 * 已就绪且未传 force 时 0 写盘直接返回。
 */
export function ensureNativeNlsSynced({ force = false } = {}) {
  const status = checkNativeNlsStatus();
  if (status.ready && !force) {
    return { action: 'already-synced', ...status };
  }

  const { appSupport, appRoot, extRoot, vscodeExtRoot } = resolveIdePaths();
  const nlsKeysPath = path.join(appRoot, 'out', 'nls.keys.json');
  const nlsMsgsPath = path.join(appRoot, 'out', 'nls.messages.json');
  if (!fs.existsSync(nlsKeysPath) || !fs.existsSync(nlsMsgsPath)) {
    return { action: 'skipped-app-not-found', ...status };
  }

  const extDir = status.extDir;
  const mainI18nPath = path.join(extDir, 'translations', 'main.i18n.json');
  const extTransDir = path.join(extDir, 'translations', 'extensions');
  const patchData = readJson(PATCH_FILE, { entries: [] });

  // 合并词条来源：现有扩展（若有）+ 用户已装官方语言包（IDE / VS Code / backup）+ 内置 650 条补丁
  const contents = {};
  const officialPacks = findOfficialZhPacks([BACKUP_DIR, vscodeExtRoot, extRoot]);
  const sources = [...officialPacks];
  if (fs.existsSync(mainI18nPath)) sources.push(extDir);

  if (sources.length === 0) {
    return { action: 'skipped-no-base-zh-pack', ...status };
  }

  // 首次构建前先备份用户原有官方语言包与注册表
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const ideOfficialPacks = findOfficialZhPacks([extRoot]);
  for (const p of ideOfficialPacks) {
    const dst = path.join(BACKUP_DIR, path.basename(p));
    if (!fs.existsSync(dst)) fs.cpSync(p, dst, { recursive: true });
  }
  const extsJsonPath = path.join(extRoot, 'extensions.json');
  if (fs.existsSync(extsJsonPath) && !fs.existsSync(path.join(BACKUP_DIR, 'extensions.json'))) {
    fs.copyFileSync(extsJsonPath, path.join(BACKUP_DIR, 'extensions.json'));
  }
  const lpJsonPath = path.join(appSupport, 'languagepacks.json');
  if (fs.existsSync(lpJsonPath) && !fs.existsSync(path.join(BACKUP_DIR, 'languagepacks.json'))) {
    fs.copyFileSync(lpJsonPath, path.join(BACKUP_DIR, 'languagepacks.json'));
  }

  fs.mkdirSync(extTransDir, { recursive: true });
  for (const srcDir of sources) {
    const m = readJson(path.join(srcDir, 'translations', 'main.i18n.json'), {});
    const srcContents = m.contents || {};
    for (const [mod, kv] of Object.entries(srcContents)) {
      if (!contents[mod]) contents[mod] = {};
      Object.assign(contents[mod], kv);
    }
    const srcExtTrans = path.join(srcDir, 'translations', 'extensions');
    if (fs.existsSync(srcExtTrans) && srcExtTrans !== extTransDir) {
      for (const fn of fs.readdirSync(srcExtTrans)) {
        if (fn.endsWith('.i18n.json')) {
          fs.copyFileSync(path.join(srcExtTrans, fn), path.join(extTransDir, fn));
        }
      }
    }
  }

  // 应用内置 650 条补全与 aboutDetail 占位符修复（最高优先级）
  for (const item of patchData.entries || []) {
    if (!item.mod || !item.key || typeof item.zh !== 'string') continue;
    if (!contents[item.mod]) contents[item.mod] = {};
    contents[item.mod][item.key] = item.zh;
  }

  const nlsKeys = readJson(nlsKeysPath, []);
  const nlsMsgs = readJson(nlsMsgsPath, []);
  const flatMessages = [];
  let idx = 0;
  let translated = 0;
  for (const [mod, keys] of nlsKeys) {
    const modMap = contents[mod] || {};
    for (const k of keys) {
      const eng = nlsMsgs[idx++];
      const zh = modMap[k];
      if (typeof zh === 'string' && zh.length > 0) {
        flatMessages.push(zh);
        translated += 1;
      } else {
        flatMessages.push(eng);
      }
    }
  }

  // 写入扩展文件与 package.json
  fs.writeFileSync(
    mainI18nPath,
    JSON.stringify({
      '': ['Antigravity IDE 完整简体中文语言包（由 antigravity-ide-plugin 自动维护）'],
      version: EXT_VERSION,
      contents,
    }),
    'utf8'
  );

  const lpTranslations = { vscode: mainI18nPath };
  const pkgTranslations = [{ id: 'vscode', path: './translations/main.i18n.json' }];
  if (fs.existsSync(extTransDir)) {
    for (const fn of fs.readdirSync(extTransDir).sort()) {
      if (fn.endsWith('.i18n.json')) {
        const id = fn.slice(0, -'.i18n.json'.length);
        lpTranslations[id] = path.join(extTransDir, fn);
        pkgTranslations.push({ id, path: `./translations/extensions/${fn}` });
      }
    }
  }

  const pkgJson = {
    name: 'language-pack-zh-hans',
    displayName: 'Antigravity IDE 中文(简体)完整语言包',
    description: '针对 Antigravity IDE 2.10.0 (VS Code 1.107.0) 100% 补全的简体中文语言包，修复关于对话框错位并补齐 Antigravity 专属界面词条。',
    version: EXT_VERSION,
    publisher: 'antigravity-ide',
    license: 'MIT',
    engines: { vscode: '^1.100.0' },
    categories: ['Language Packs'],
    contributes: {
      localizations: [
        {
          languageId: 'zh-cn',
          languageName: 'Chinese Simplified',
          localizedLanguageName: '中文(简体)',
          translations: pkgTranslations,
        },
      ],
    },
  };
  fs.writeFileSync(path.join(extDir, 'package.json'), JSON.stringify(pkgJson, null, 2), 'utf8');

  // 更新 extensions.json 并清理已备份的旧 ms-ceintl 扩展目录避免冲突
  if (fs.existsSync(extsJsonPath)) {
    const reg = readJson(extsJsonPath, []);
    const filtered = reg.filter((e) => {
      const id = String(e?.identifier?.id || '').toLowerCase();
      return id !== 'ms-ceintl.vscode-language-pack-zh-hans' && id !== EXT_ID.toLowerCase();
    });
    filtered.unshift({
      identifier: { id: EXT_ID },
      version: EXT_VERSION,
      location: { $mid: 1, path: extDir, scheme: 'file' },
      relativeLocation: EXT_FOLDER,
      metadata: { installedTimestamp: Date.now(), pinned: true, source: 'vsix' },
    });
    fs.writeFileSync(extsJsonPath, JSON.stringify(filtered), 'utf8');
  }
  for (const p of ideOfficialPacks) {
    try { fs.rmSync(p, { recursive: true, force: true }); } catch {}
  }

  // 重建 languagepacks.json 与 clp 缓存
  const lpHash = status.expectedHash;
  const languagepacks = {
    'zh-cn': {
      hash: lpHash,
      extensions: [{ extensionIdentifier: { id: EXT_ID }, version: EXT_VERSION }],
      translations: lpTranslations,
      label: '中文(简体)',
    },
  };
  fs.mkdirSync(appSupport, { recursive: true });
  fs.writeFileSync(lpJsonPath, JSON.stringify(languagepacks), 'utf8');

  const clpBase = path.join(appSupport, 'clp', `${lpHash}.zh-cn`);
  const clpCommitDir = path.join(clpBase, status.commit);
  fs.mkdirSync(clpCommitDir, { recursive: true });
  fs.writeFileSync(path.join(clpBase, 'tcf.json'), JSON.stringify(lpTranslations), 'utf8');
  fs.writeFileSync(path.join(clpCommitDir, 'nls.messages.json'), JSON.stringify(flatMessages), 'utf8');

  return {
    action: 'synced',
    total: idx,
    translated,
    coverage: idx > 0 ? Number(((translated / idx) * 100).toFixed(2)) : 0,
    ...checkNativeNlsStatus(),
  };
}

export function restoreOriginalNls() {
  const { appSupport, extRoot } = resolveIdePaths();
  const customDir = path.join(extRoot, EXT_FOLDER);
  if (fs.existsSync(customDir)) {
    fs.rmSync(customDir, { recursive: true, force: true });
  }
  for (const p of findOfficialZhPacks([BACKUP_DIR])) {
    const dst = path.join(extRoot, path.basename(p));
    if (!fs.existsSync(dst)) fs.cpSync(p, dst, { recursive: true });
  }
  const origExtsJson = path.join(BACKUP_DIR, 'extensions.json');
  if (fs.existsSync(origExtsJson)) {
    fs.copyFileSync(origExtsJson, path.join(extRoot, 'extensions.json'));
  }
  const origLpJson = path.join(BACKUP_DIR, 'languagepacks.json');
  if (fs.existsSync(origLpJson)) {
    fs.copyFileSync(origLpJson, path.join(appSupport, 'languagepacks.json'));
  }
  return { ok: true, restored: true };
}
