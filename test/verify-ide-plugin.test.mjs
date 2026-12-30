/**
 * Antigravity IDE 插件端到端自动化回归测试
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FLUX_DIR = path.join(PLUGIN_ROOT, 'sidecars', 'nocturne-flux');
const SUITE_DIR = path.join(PLUGIN_ROOT, 'sidecars', 'ide-suite');

const { PORT_FILE } = require(path.join(FLUX_DIR, 'src/utils/fs-safe.cjs'));
const {
  isEligibleTarget,
  classifyIdeTarget,
} = require(path.join(FLUX_DIR, 'src/cdp/transport.cjs'));
const { createFluxBuilder } = require(path.join(FLUX_DIR, 'src/builder.cjs'));
const {
  loadL10nDictionaries,
  buildAiL10nExpression,
  buildWorkbenchL10nExpression,
  REMOVE_L10N_EXPRESSION,
} = require(path.join(SUITE_DIR, 'ide-l10n.cjs'));
const { handleMcpJsonRpcMessage } = await import(path.join(SUITE_DIR, 'mcp-entry.mjs'));
const { checkNativeNlsStatus } = await import(path.join(SUITE_DIR, 'ide-nls-sync.mjs'));

test('1. plugin.json 与 mcp_config.json 规范且独立命名', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'plugin.json'), 'utf8'));
  const allowedKeys = new Set(['name', 'displayName', 'version', 'description', 'logo', 'suggestedPrompts', 'author', 'homepage', 'repository', 'disabled']);
  for (const k of Object.keys(manifest)) {
    assert.ok(allowedKeys.has(k), `Unexpected top-level field in plugin.json: ${k}`);
  }
  assert.equal(manifest.name, 'antigravity-ide-plugin');
  assert.equal(manifest.displayName, 'Antigravity IDE 插件');
  assert.ok(fs.existsSync(path.join(PLUGIN_ROOT, manifest.logo)));

  const mcp = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'mcp_config.json'), 'utf8'));
  assert.ok(mcp.mcpServers['antigravity-ide-suite']);
  assert.equal(mcp.mcpServers.host, undefined, 'Must not collide with usage-monitor MCP server names');
  assert.equal(mcp.mcpServers['nocturne-flux'], undefined, 'Must not collide with usage-monitor MCP server names');
});

test('2. MCP Stdio 宿主入口保持 0 Token 工具开销', () => {
  const initResp = handleMcpJsonRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, '1.0.0');
  assert.equal(initResp.result.serverInfo.name, 'antigravity-ide-suite');
  const toolsResp = handleMcpJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, '1.0.0');
  assert.deepEqual(toolsResp.result.tools, []);
});

test('3. PORT_FILE 严格锁定 Antigravity IDE，不触碰桌面端 Antigravity', () => {
  assert.ok(PORT_FILE.includes('Antigravity IDE'), `PORT_FILE must target Antigravity IDE, got: ${PORT_FILE}`);
});

test('4. CDP 目标分类精准隔离 AI 侧边栏 iframe、Agent Manager 与 VS Code 主窗口', () => {
  const sidebarIframe = {
    type: 'iframe',
    url: 'http://127.0.0.1:57230/?extensionView=true&extensionVariant=vs-code&hostVariant=antigravity-ide',
    webSocketDebuggerUrl: 'ws://127.0.0.1:56045/devtools/page/1',
  };
  const agentManagerPage = {
    type: 'page',
    url: 'vscode-file://vscode-app/Applications/Antigravity%20IDE.app/Contents/Resources/app/out/vs/code/electron-browser/workbench/workbench-jetski-agent.html',
    webSocketDebuggerUrl: 'ws://127.0.0.1:56045/devtools/page/2',
  };
  const ideWorkbenchPage = {
    type: 'page',
    url: 'vscode-file://vscode-app/Applications/Antigravity%20IDE.app/Contents/Resources/app/out/vs/code/electron-browser/workbench/workbench.html',
    webSocketDebuggerUrl: 'ws://127.0.0.1:56045/devtools/page/3',
  };
  const desktopAppPage = {
    type: 'page',
    url: 'http://127.0.0.1:19222/c/1234',
    title: 'Antigravity',
    webSocketDebuggerUrl: 'ws://127.0.0.1:19222/devtools/page/4',
  };

  assert.equal(isEligibleTarget(sidebarIframe), true);
  assert.equal(classifyIdeTarget(sidebarIframe), 'ai_ui');
  assert.equal(isEligibleTarget(agentManagerPage), true);
  assert.equal(classifyIdeTarget(agentManagerPage), 'ai_ui');
  // 主 Workbench 窗口不能注入全屏 Nocturne Flux CSS，仅做安全白名单汉化
  assert.equal(isEligibleTarget(ideWorkbenchPage), false);
  assert.equal(classifyIdeTarget(ideWorkbenchPage), 'workbench');
  // 桌面端页面不匹配
  assert.equal(isEligibleTarget(desktopAppPage), false);
});

test('5. Nocturne Flux IDE 编译器全部通道语法通过且包含 ide-overrides.css', () => {
  const builder = createFluxBuilder(FLUX_DIR);
  const { css } = builder.compileCss();
  assert.ok(css.includes('data-agy-ide-sidebar'), 'Compiled CSS must include IDE sidebar overrides');
  assert.ok(css.includes('Songti SC'), 'Compiled CSS must preserve Songti SC typography');

  const cfg = { language: 'zh-CN', effortSliderModule: 'on', workbenchEnhancer: 'on', userBubbleStyle: 'prism', permissionIconTone: 'duotone' };
  for (const [name, expr] of Object.entries({
    core: builder.buildCoreExpression(cfg),
    effortSlider: builder.buildEffortSliderExpression(cfg),
    workbench: builder.buildWorkbenchExpression(cfg),
    visualAccents: builder.buildVisualAccentsExpression(cfg),
    removeAll: builder.REMOVE_ALL_EXPRESSION,
  })) {
    assert.ok(expr.length > 100, `Channel ${name} should produce code`);
    new vm.Script(expr, { filename: `flux-${name}.js` });
  }
});

test('6. 双通道汉化表达式语法合法且词库规模达标', () => {
  const { aiDict, wbDict, templates } = loadL10nDictionaries();
  assert.ok(Object.keys(aiDict).length >= 6000, `Expected >=6000 AI static entries, got ${Object.keys(aiDict).length}`);
  assert.ok(templates.length >= 1200, `Expected >=1200 official regex templates, got ${templates.length}`);
  assert.ok(Object.keys(wbDict).length >= 120, `Expected >=120 Workbench safe entries, got ${Object.keys(wbDict).length}`);

  new vm.Script(buildAiL10nExpression(aiDict, templates, 'test-v1'), { filename: 'l10n-ai.js' });
  new vm.Script(buildWorkbenchL10nExpression(wbDict, 'test-v1'), { filename: 'l10n-wb.js' });
  new vm.Script(REMOVE_L10N_EXPRESSION, { filename: 'l10n-rm.js' });
});

test('7. 原生 100% 核心 NLS 语言包状态与 aboutDetail 修复校验', () => {
  const st = checkNativeNlsStatus();
  assert.equal(st.ready, true, `Native NLS should be ready: ${JSON.stringify(st)}`);
  const msgs = JSON.parse(fs.readFileSync(st.clpMsgFile, 'utf8'));
  assert.equal(msgs.length, 16558);
  const aboutFixed = msgs.some((m) => m.includes('{0} 版本: {1}\nVSCode OSS 版本: {2}'));
  assert.equal(aboutFixed, true, 'aboutDetail placeholder order fix must be present in clp nls.messages.json');
});
