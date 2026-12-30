#!/usr/bin/env node
/**
 * @fileoverview Antigravity IDE 插件命令行管理工具
 * 用法：
 *   node cli.mjs status       查看原生 NLS、IDE 端口与插件状态
 *   node cli.mjs inject       立即单次热注入（全量汉化 + Nocturne Flux 墨曜流光 IDE 美化）
 *   node cli.mjs remove       从当前 IDE 窗口无痕移除注入
 *   node cli.mjs sync-nls     强制重新同步 100% 原生中文核心语言包
 *   node cli.mjs restore-nls  还原备份的原版中文语言包
 */

import { injectOnce, removeAllFromIde } from './daemon.mjs';
import { checkNativeNlsStatus, ensureNativeNlsSynced, restoreOriginalNls } from './ide-nls-sync.mjs';

const cmd = process.argv[2] || 'status';

if (cmd === 'status') {
  console.log(JSON.stringify({ nativeNls: checkNativeNlsStatus() }, null, 2));
} else if (cmd === 'inject') {
  const res = await injectOnce();
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'remove') {
  const res = await removeAllFromIde();
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'sync-nls') {
  const res = ensureNativeNlsSynced({ force: true });
  console.log(JSON.stringify(res, null, 2));
} else if (cmd === 'restore-nls') {
  const res = restoreOriginalNls();
  console.log(JSON.stringify(res, null, 2));
} else {
  console.error(`未知子命令: ${cmd}\n支持: status | inject | remove | sync-nls | restore-nls`);
  process.exit(1);
}
