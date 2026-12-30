// Antigravity IDE 插件 · 双通道无损实时汉化表达式构建器（零外部依赖）
'use strict';

const fs = require('fs');
const path = require('path');
const { serializeJsonForEval } = require('../nocturne-flux/src/utils/fs-safe.cjs');

const DATA_DIR = path.join(__dirname, 'data');
const AI_DICT_PATH = path.join(DATA_DIR, 'zh-CN.json');
const WB_DICT_PATH = path.join(DATA_DIR, 'workbench-zh-CN.json');
const TPL_PATH = path.join(DATA_DIR, 'templates-zh-CN.json');

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function loadL10nDictionaries() {
  const aiDict = readJsonSafe(AI_DICT_PATH, {}).translations || {};
  const wbDict = readJsonSafe(WB_DICT_PATH, {}).translations || {};
  const templates = readJsonSafe(TPL_PATH, []);
  return { aiDict, wbDict, templates };
}

function getL10nSignature() {
  let sig = '';
  for (const p of [AI_DICT_PATH, WB_DICT_PATH, TPL_PATH]) {
    try {
      const st = fs.statSync(p);
      sig += `${Math.floor(st.mtimeMs)}:${st.size}|`;
    } catch {
      sig += '0:0|';
    }
  }
  return sig;
}

/**
 * 构建 AI 侧边栏 (extensionView=true iframe) & Agent Manager 注入式全量汉化引擎。
 * 特性：
 * - 6,200+ 静态词典（Google 官方 2.43+ 词库优先 + 社区词库 + 扩展词条）
 * - 1,238 条首词分桶 + 锚点预检官方模板正则（毫秒级零卡顿）
 * - 45 条高频耗时/状态/计数/额度动态规则
 * - 严格隔离用户消息、AI 正文、思考正文、代码块、Markdown 渲染区与输入框
 */
function buildAiL10nExpression(aiDict, templates, versionTag) {
  const dictJson = serializeJsonForEval(aiDict);
  const tplJson = serializeJsonForEval(templates);
  const verJson = serializeJsonForEval(versionTag);

  return `(() => {
  try {
    const VERSION = ${verJson};
    const dict = ${dictJson};
    const rawTemplates = ${tplJson};

    if (window.__agyIdeZh && window.__agyIdeZh.version === VERSION && window.__agyIdeZhObserver) {
      if (window.__agyIdeZhWalk) window.__agyIdeZhWalk();
      return { ok: true, reused: true, mode: 'ai_ui', translated: window.__agyIdeZh.translated };
    }

    if (window.__agyIdeZhObserver) {
      try { window.__agyIdeZhObserver.disconnect(); } catch {}
    }
    if (window.__agyIdeZhTimer) {
      clearInterval(window.__agyIdeZhTimer);
      window.__agyIdeZhTimer = null;
    }

    const state = {
      version: VERSION,
      mode: 'ai_ui',
      translated: 0,
      skippedProse: 0,
      walkedNonEmpty: false,
    };
    window.__agyIdeZh = state;

    // 1. 首词分桶正则索引（保证单次文本节点匹配 < 0.05ms）
    const byFirstWord = new Map();
    const wildcardRules = [];
    for (const item of rawTemplates) {
      try {
        const p = item.p;
        const r = item.r;
        const re = new RegExp(p);
        const m = p.match(/^\\^([A-Za-z][A-Za-z0-9'-]*)/);
        if (m) {
          const fw = m[1].toLowerCase();
          let arr = byFirstWord.get(fw);
          if (!arr) { arr = []; byFirstWord.set(fw, arr); }
          arr.push([re, r]);
        } else {
          const plain = p.replace(/^\\^|\\$$/g, '').replace(/\\(\\.\\+\\?\\)|\\\\\\d+/g, '\\n').replace(/\\\\(.)/g, '$1');
          const segs = plain.split('\\n').map((s) => s.trim()).filter((s) => s.length >= 3);
          segs.sort((a, b) => b.length - a.length);
          wildcardRules.push([re, r, segs[0] || '']);
        }
      } catch {}
    }

    // 2. 高频动态文案规则
    const fmtDuration = (s) => s
      .replace(/(\\d+)\\s*d\\b/g, '$1 天')
      .replace(/(\\d+)\\s*h\\b/g, '$1 小时')
      .replace(/(\\d+)\\s*m\\b/g, '$1 分钟')
      .replace(/(\\d+)\\s*s\\b/g, '$1 秒');

    const fmtReset = (s) => s
      .replace(/<\\s*1\\s*m\\b/gi, '不到 1 分钟')
      .replace(/(\\d+)\\s*d\\b/gi, '$1天')
      .replace(/(\\d+)\\s*h\\b/gi, '$1小时')
      .replace(/(\\d+)\\s*m\\b/gi, '$1分钟')
      .replace(/(\\d+)\\s*s\\b/gi, '$1秒');

    const DYNAMIC = [
      [/^Thought for\\s+(.+)$/, (m) => '思考耗时 ' + fmtDuration(m[1])],
      [/^Worked for\\s+(.+)$/, (m) => '耗时 ' + fmtDuration(m[1])],
      [/^Thinking\\.\\.\\.$/, () => '思考中...'],
      [/^Thinking$/, () => '思考中'],
      [/^Working\\.\\.\\.$/, () => '正在执行...'],
      [/^Working$/, () => '正在执行'],
      [/^Analyzed$/, () => '已分析'],
      [/^No more older messages$/, () => '没有更早的消息了'],
      [/^No more older messages,\\s*showing\\s+(\\d+)\\s+of\\s+(\\d+)$/, (m) => \`没有更早的消息了（已显示 \${m[1]} / \${m[2]}）\`],
      [/^Load older messages,\\s*showing\\s+(\\d+)\\s+of\\s+(\\d+)$/, (m) => \`加载更早的消息（已显示 \${m[1]} / \${m[2]}）\`],
      [/^Showing\\s+(\\d+)\\s+of\\s+(\\d+)$/i, (m) => \`已显示 \${m[1]} / \${m[2]}\`],
      [/^(\\d+)\\s+files?\\s+changed$/i, (m) => \`\${m[1]} 个文件已更改\`],
      [/^(\\d+)\\s+active\\s+conversations?$/i, (m) => \`\${m[1]} 个进行中的对话\`],
      [/^(\\d+)\\s*(s|m|h|d)\\s+ago$/, (m) => \`\${m[1]} \${({ s: '秒', m: '分钟', h: '小时', d: '天' })[m[2]]}前\`],
      [/^(\\d+)\\s+minutes?\\s+ago$/i, (m) => \`\${m[1]} 分钟前\`],
      [/^(\\d+)\\s+hours?\\s+ago$/i, (m) => \`\${m[1]} 小时前\`],
      [/^(\\d+)\\s+days?\\s+ago$/i, (m) => \`\${m[1]} 天前\`],
      [/^just now$/i, () => '刚刚'],
      [/^Select model,\\s*current:\\s*(.+)$/, (m) => \`选择模型（当前：\${m[1]}）\`],
      [/^(Agent permissions|Permission|Security)\\s*preset selector,\\s*current:\\s*(.+)$/i, (m) => \`权限预设（当前：\${m[2]}）\`],
      [/^Conversation:\\s*(.+)$/, (m) => \`对话：\${m[1]}\`],
      [/^Rules:\\s*(\\d+)\\s*tokens$/i, (m) => \`规则：\${m[1]} 个 Token\`],
      [/^Tokens:\\s*(\\d+)$/i, (m) => \`Token 数：\${m[1]}\`],
      [/^(\\d+)\\s*tokens$/i, (m) => \`\${m[1]} 个 Token\`],
      [/^Child Subagents\\s*\\(\\s*(\\d+)\\s*\\)$/i, (m) => \`子智能体 (\${m[1]})\`],
      [/^Subagents?\\s*\\(\\s*(\\d+)\\s*\\)$/i, (m) => \`子智能体 (\${m[1]})\`],
      [/^Tools\\s*\\(\\s*(\\d+)\\s*\\)$/i, (m) => \`工具 (\${m[1]})\`],
      [/^Tool Calls\\s*\\(\\s*(\\d+)\\s*\\)$/i, (m) => \`工具调用 (\${m[1]})\`],
      [/^Show more\\s*\\(\\s*(\\d+)\\s*\\)$/i, (m) => \`显示更多 (\${m[1]})\`],
      [/^Show less$/i, () => '收起'],
      [/^Run command:\\s*(.+)$/, (m) => \`执行命令：\${m[1]}\`],
      [/^Running command$/, () => '正在执行命令'],
      [/^Resets in\\s+(.+)$/i, (m) => \`\${fmtReset(m[1])}后重置\`],
      [/^Weekly Limit Remaining:\\s*(.+)$/i, (m) => \`每周剩余额度：\${m[1]}\`],
      [/^Five Hour Limit Remaining:\\s*(.+)$/i, (m) => \`5 小时剩余额度：\${m[1]}\`],
      [/^Fold lines\\s+(\\d+)\\s*-\\s*(\\d+)$/, (m) => \`折叠第 \${m[1]}-\${m[2]} 行\`],
      [/^Remove\\s+(.+?)\\s+from Recent$/i, (m) => \`从最近列表中移除 \${m[1]}\`],
      [/^Remove shortcut\\s+(.+?)\\s+for\\s+(.+)$/i, (m) => \`移除 \${m[2]} 的快捷键 \${m[1]}\`],
      [/^(\\d+)\\s+steps?$/i, (m) => \`\${m[1]} 个步骤\`],
      [/^(\\d+)\\s+tool calls?$/i, (m) => \`\${m[1]} 次工具调用\`],
      [/^(\\d+)\\s+queued messages?$/i, (m) => \`\${m[1]} 条排队消息\`],
      [/^Read\\s+(\\d+)\\s+files?$/i, (m) => \`已读取 \${m[1]} 个文件\`],
      [/^Edited\\s+(\\d+)\\s+files?$/i, (m) => \`已编辑 \${m[1]} 个文件\`],
      [/^Ran\\s+(\\d+)\\s+commands?$/i, (m) => \`已运行 \${m[1]} 条命令\`],
    ];

    // 3. 严格内容隔离（保护用户消息、AI 正文、代码、输入框、Nocturne Flux 标记跳过元素）
    const SKIP_TAGS = new Set([
      'SCRIPT', 'STYLE', 'CODE', 'PRE', 'KBD', 'SAMP', 'TEXTAREA',
      'NOSCRIPT', 'SVG', 'CANVAS', 'IFRAME', 'MATH',
    ]);
    const SKIP_TESTIDS = new Set([
      'user-message-content',
      'user-message-bubble',
      'planner-response-text',
      'thought-content',
      'code-block',
      'terminal-output',
      'diff-viewer',
    ]);

    function isSkippedElement(el) {
      if (!el || el.nodeType !== 1) return false;
      if (SKIP_TAGS.has(el.tagName)) return true;
      if (el.isContentEditable) return true;
      if (
        el.getAttribute('data-antigravity-zh-skip') === '1' ||
        el.getAttribute('data-no-translate') === 'true' ||
        el.getAttribute('data-agy-no-translate') === 'true' ||
        el.getAttribute('translate') === 'no'
      ) {
        return true;
      }
      const tid = el.getAttribute('data-testid');
      if (tid && SKIP_TESTIDS.has(tid)) {
        state.skippedProse++;
        return true;
      }
      const cls = el.className;
      if (typeof cls === 'string' && cls) {
        if (/(^|\\s)(markdown-body|monaco-editor|cm-editor|cm-content|xterm|prose|message-content|chat-message|conversation-message|artifact-content|trajectory-content|katex)(\\s|$)/.test(cls)) {
          state.skippedProse++;
          return true;
        }
      }
      return false;
    }

    function hasSkippedAncestor(node) {
      let cur = node.nodeType === 1 ? node : node.parentElement;
      while (cur && cur.nodeType === 1) {
        if (isSkippedElement(cur)) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    const hasLatin = /[A-Za-z]/;

    function translateCore(raw) {
      if (!raw) return null;
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 600 || !hasLatin.test(trimmed)) return null;

      let zh = dict[trimmed];
      if (zh) return zh;
      if (trimmed.endsWith(':') && dict[trimmed.slice(0, -1)]) {
        return dict[trimmed.slice(0, -1)] + '：';
      }
      if (trimmed.endsWith('...') && dict[trimmed.slice(0, -3)]) {
        return dict[trimmed.slice(0, -3)] + '...';
      }

      for (const [re, fn] of DYNAMIC) {
        const m = trimmed.match(re);
        if (m) return fn(m);
      }

      const fwMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9'-]*)/);
      if (fwMatch) {
        const bucket = byFirstWord.get(fwMatch[1].toLowerCase());
        if (bucket) {
          for (const [re, repl] of bucket) {
            if (re.test(trimmed)) return trimmed.replace(re, repl);
          }
        }
      }

      for (const [re, repl, anchor] of wildcardRules) {
        if (anchor && !trimmed.includes(anchor)) continue;
        if (re.test(trimmed)) return trimmed.replace(re, repl);
      }
      return null;
    }

    const ATTRS = ['placeholder', 'title', 'aria-label'];

    function handleTextNode(node) {
      if (!node || node.nodeType !== 3) return;
      const val = node.nodeValue;
      if (!val || !hasLatin.test(val)) return;
      if (hasSkippedAncestor(node)) return;
      const zh = translateCore(val);
      if (zh) {
        const lead = val.match(/^\\s*/)[0];
        const trail = val.match(/\\s*$/)[0];
        const next = lead + zh + trail;
        if (next !== val) {
          node.nodeValue = next;
          state.translated++;
        }
      }
    }

    function handleAttrs(el) {
      if (!el || el.nodeType !== 1) return;
      if (SKIP_TAGS.has(el.tagName)) return;
      if (
        el.getAttribute('data-antigravity-zh-skip') === '1' ||
        el.getAttribute('data-no-translate') === 'true'
      ) return;
      for (const attr of ATTRS) {
        const val = el.getAttribute(attr);
        if (!val || !hasLatin.test(val)) continue;
        const zh = translateCore(val);
        if (zh && zh !== val) {
          el.setAttribute(attr, zh);
          state.translated++;
        }
      }
    }

    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) { handleTextNode(node); return; }
      if (node.nodeType !== 1) return;
      if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable) {
        handleAttrs(node);
        return;
      }
      if (isSkippedElement(node)) return;
      handleAttrs(node);
      for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
    }

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          m.addedNodes.forEach((n) => walk(n));
        } else if (m.type === 'characterData') {
          handleTextNode(m.target);
        } else if (m.type === 'attributes' && m.target) {
          handleAttrs(m.target);
        }
      }
    });

    function ensureObserver() {
      const targetNode = document.body || document.documentElement;
      if (!targetNode) return;
      if (window.__agyIdeZhObservedTarget === targetNode && window.__agyIdeZhObserver === observer) return;
      if (window.__agyIdeZhObserver) {
        try { window.__agyIdeZhObserver.disconnect(); } catch {}
      }
      observer.observe(targetNode, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTRS,
      });
      window.__agyIdeZhObserver = observer;
      window.__agyIdeZhObservedTarget = targetNode;
    }

    window.__agyIdeZhWalk = () => {
      ensureObserver();
      if (document.body) {
        walk(document.body);
        const vis = (document.body.innerText || '').trim();
        if (state.translated > 0 || vis.length > 40) state.walkedNonEmpty = true;
      }
    };

    ensureObserver();
    if (document.body) window.__agyIdeZhWalk();
    document.addEventListener('DOMContentLoaded', () => window.__agyIdeZhWalk(), { once: true });

    let sweeps = 0;
    window.__agyIdeZhTimer = setInterval(() => {
      sweeps++;
      window.__agyIdeZhWalk();
      if (sweeps >= 16) {
        clearInterval(window.__agyIdeZhTimer);
        window.__agyIdeZhTimer = null;
      }
    }, 500);

    return {
      ok: true,
      mode: 'ai_ui',
      entries: Object.keys(dict).length,
      templates: rawTemplates.length,
      translated: state.translated,
      skippedProse: state.skippedProse,
    };
  } catch (err) {
    return { ok: false, mode: 'ai_ui', error: String(err?.message || err).slice(0, 300) };
  }
})()`;
}

/**
 * 构建 IDE 主窗口 Workbench 安全白名单汉化脚本。
 * 仅补译未走 NLS 的扩展命令、设置描述、活动栏、面板标签、状态栏与右键菜单，
 * 绝对跳过代码编辑器、终端、文件资源管理器与 Git 文件列表。
 */
function buildWorkbenchL10nExpression(wbDict, versionTag) {
  const dictJson = serializeJsonForEval(wbDict);
  const verJson = serializeJsonForEval(versionTag);

  return `(() => {
  try {
    const VERSION = ${verJson};
    const dict = ${dictJson};

    if (window.__agyIdeZh && window.__agyIdeZh.version === VERSION && window.__agyIdeZhObserver) {
      if (window.__agyIdeZhWalk) window.__agyIdeZhWalk();
      return { ok: true, reused: true, mode: 'workbench', translated: window.__agyIdeZh.translated };
    }

    if (window.__agyIdeZhObserver) {
      try { window.__agyIdeZhObserver.disconnect(); } catch {}
    }
    if (window.__agyIdeZhTimer) {
      clearInterval(window.__agyIdeZhTimer);
      window.__agyIdeZhTimer = null;
    }

    const state = { version: VERSION, mode: 'workbench', translated: 0, walkedNonEmpty: true };
    window.__agyIdeZh = state;

    const SAFE_ROOT_SELECTOR = [
      '.quick-input-widget',
      '.settings-editor',
      '.part.activitybar',
      '.part.sidebar .composite.title',
      '.part.sidebar .pane-header',
      '.part.auxiliarybar .composite.title',
      '.part.auxiliarybar .pane-header',
      '.part.panel .composite.title',
      '.part.panel .pane-header',
      '.part.statusbar',
      '.gettingStartedContainer',
      '.editor-group-watermark',
      '.context-view',
      '.monaco-menu',
      '.notifications-toasts',
      '.notifications-list-container',
      '.monaco-dialog-box',
    ].join(', ');

    const FORBIDDEN_SELECTOR = [
      '.monaco-editor',
      '.xterm',
      '.terminal',
      '.explorer-folders-view',
      '.scm-view',
      '.monaco-tokenized-source',
      'code',
      'pre',
      'input',
      'textarea',
      '[contenteditable="true"]',
    ].join(', ');

    const PREFIX_MAP = {
      'Antigravity': 'Antigravity',
      'Remote-SSH': '远程 - SSH',
      'Dev Containers': '开发容器',
      'Remote-WSL': '远程 - WSL',
    };

    const hasLatin = /[A-Za-z]/;

    function translateWb(raw) {
      if (!raw) return null;
      const t = raw.trim();
      if (!t || !hasLatin.test(t) || t.length > 600) return null;
      if (dict[t]) return dict[t];
      const m = t.match(/^(Antigravity|Remote-SSH|Dev Containers|Remote-WSL):\\s*(.+)$/);
      if (m && dict[m[2]]) return \`\${PREFIX_MAP[m[1]]}: \${dict[m[2]]}\`;
      return null;
    }

    function inSafeZone(node) {
      const el = node.nodeType === 1 ? node : node.parentElement;
      if (!el || !el.closest) return false;
      if (el.closest(FORBIDDEN_SELECTOR)) return false;
      return !!el.closest(SAFE_ROOT_SELECTOR);
    }

    function handleText(node) {
      if (!node || node.nodeType !== 3) return;
      const val = node.nodeValue;
      if (!val || !hasLatin.test(val) || !inSafeZone(node)) return;
      const zh = translateWb(val);
      if (zh) {
        const lead = val.match(/^\\s*/)[0];
        const trail = val.match(/\\s*$/)[0];
        const next = lead + zh + trail;
        if (next !== val) {
          node.nodeValue = next;
          state.translated++;
        }
      }
    }

    const ATTRS = ['title', 'aria-label'];
    function handleAttrs(el) {
      if (!el || el.nodeType !== 1 || !inSafeZone(el)) return;
      for (const a of ATTRS) {
        const val = el.getAttribute(a);
        if (!val || !hasLatin.test(val)) continue;
        const zh = translateWb(val);
        if (zh && zh !== val) {
          el.setAttribute(a, zh);
          state.translated++;
        }
      }
    }

    function walkSafeContainer(root) {
      if (!root || root.nodeType !== 1) return;
      if (root.matches && root.matches(FORBIDDEN_SELECTOR)) return;
      handleAttrs(root);
      for (let c = root.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) handleText(c);
        else if (c.nodeType === 1) walkSafeContainer(c);
      }
    }

    function scanAllSafeZones() {
      document.querySelectorAll(SAFE_ROOT_SELECTOR).forEach((r) => walkSafeContainer(r));
    }

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          m.addedNodes.forEach((n) => {
            if (n.nodeType === 3) handleText(n);
            else if (n.nodeType === 1) {
              if (inSafeZone(n)) walkSafeContainer(n);
              else if (n.querySelectorAll) {
                n.querySelectorAll(SAFE_ROOT_SELECTOR).forEach((r) => walkSafeContainer(r));
              }
            }
          });
        } else if (m.type === 'characterData') {
          handleText(m.target);
        } else if (m.type === 'attributes' && m.target) {
          handleAttrs(m.target);
        }
      }
    });

    function ensureObserver() {
      const targetNode = document.body || document.documentElement;
      if (!targetNode) return;
      observer.observe(targetNode, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTRS,
      });
      window.__agyIdeZhObserver = observer;
    }

    window.__agyIdeZhWalk = () => {
      ensureObserver();
      scanAllSafeZones();
    };

    ensureObserver();
    scanAllSafeZones();

    return { ok: true, mode: 'workbench', entries: Object.keys(dict).length, translated: state.translated };
  } catch (err) {
    return { ok: false, mode: 'workbench', error: String(err?.message || err).slice(0, 300) };
  }
})()`;
}

const REMOVE_L10N_EXPRESSION = `(() => {
  try { window.__agyIdeZhObserver?.disconnect?.(); } catch {}
  try { if (window.__agyIdeZhTimer) clearInterval(window.__agyIdeZhTimer); } catch {}
  for (const k of ['__agyIdeZh', '__agyIdeZhObserver', '__agyIdeZhObservedTarget', '__agyIdeZhTimer', '__agyIdeZhWalk']) {
    try { delete window[k]; } catch {}
  }
  return { ok: true, status: 'l10n-removed' };
})()`;

module.exports = {
  loadL10nDictionaries,
  getL10nSignature,
  buildAiL10nExpression,
  buildWorkbenchL10nExpression,
  REMOVE_L10N_EXPRESSION,
};
