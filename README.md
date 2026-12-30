<div align="center">

<img src="assets/logo.svg" alt="Antigravity IDE 插件 Logo" width="84" />

# Antigravity IDE 插件 (`Antigravity-IDE-Plugin`)

面向 **Google Antigravity IDE (v2.10.0 / VS Code 1.107.0+)** 的**独立全量汉化 + Nocturne Flux 墨曜流光 IDE 适配美化插件** —— **0 外部 npm 依赖**、**0 上下文 Token 损耗**、**零修改官方 `.app` 签名**、与桌面端 Antigravity 插件彻底隔离。

[![Version](https://img.shields.io/badge/version-v1.0.0-10b981?style=flat-square)](https://github.com/tiantutu798-bit/Antigravity-IDE-Plugin)
[![License](https://img.shields.io/badge/license-GPL--3.0--only-3b82f6?style=flat-square)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0%20npm%20%E4%BE%9D%E8%B5%96-10b981?style=flat-square)](#安装)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-6366f1?style=flat-square)](#安装)

</div>

---

## 为什么需要独立的 Antigravity IDE 插件？

与桌面端 [`Gemini-Nocturne-Flux`](https://github.com/tiantutu798-bit/Gemini-Nocturne-Flux)（`usage-monitor`）相比，**Antigravity IDE** 基于 VS Code 架构，其 AI 对话界面运行在 `extensionView=true` 嵌入式 `iframe` 中，且存在大量 IDE 专属 NLS 缺失与“关于”对话框字段错位。本插件专为 Antigravity IDE 打造，与桌面端插件完全分离、零冲突共存：

| 维度 | 桌面端插件 (`usage-monitor`) | 本插件 (`antigravity-ide-plugin`) |
| :--- | :--- | :--- |
| **目标客户端** | Antigravity 2.0 桌面端 (`Antigravity.app`) | **Antigravity IDE (`Antigravity IDE.app`)** |
| **CDP 端口源** | `Antigravity/DevToolsActivePort` | **`Antigravity IDE/DevToolsActivePort`** |
| **IDE 侧边栏 `iframe` 光学美化** | 不支持（跳过子帧） | **原生放行 `extensionView=true` + 窄侧栏 CSS 修正** |
| **VS Code 主编辑窗口保护** | — | **仅安全 UI 白名单补译，绝不触碰代码编辑器/终端/文件树** |
| **IDE 原生核心 NLS 语言包** | 未包含 | **16,558 / 16,558 (100%) 补全 + 修复“关于”错位** |
| **AI 侧边栏实时汉化** | 未包含 | **6,231 静态词典 + 1,238 官方模板正则 + 45 动态规则** |
| **双开 PID 锁防互杀** | 共享单锁 | **独立数据目录 + 心跳租约锁（自动待机接管，零重启风暴）** |

---

## 核心特性

1. **100% 原生核心 NLS 中文语言包与“关于”对话框修复**
   - 自动基于已装官方中文语言包合并内置的 **650 条补全词条**（含 115 条 Antigravity 专属欢迎页/状态栏/Onboarding/插件/自定义词条与 VS Code 1.107.0 新增词条），核心覆盖率 **16,558 / 16,558（100.00%）**；
   - 修复原 1.106.0 语言包在 Antigravity IDE 中导致的“关于（About）”对话框字段串行错位问题；
   - 补齐 94 个内置扩展的 `.i18n.json` 翻译；
   - **零修改 `/Applications/Antigravity IDE.app`**，完整保留 Apple 代码签名与 `product.json` 完整性校验。

2. **AI 侧边栏与内置扩展全量无损实时汉化**
   - **AI 侧边栏 (`extensionView=true` iframe) 与 Agent Manager**：融合 **6,231 条静态精准词典**（Google 官方最新 `en → zh-CN` 词库优先 + 社区词库）+ **1,238 条首词分桶加速的官方动态模板正则** + **45 条高频耗时/状态/计数/额度规则**；
   - **严格正文隔离**：跳过用户消息正文、AI 回复正文、思考正文、代码块、Markdown 渲染区与输入框，绝不误译代码或 Prompt；
   - **IDE 主窗口安全白名单补译**：仅在命令面板、设置页、活动栏、侧栏/面板标题、状态栏、欢迎页、右键菜单与通知中补译 **135 条** `agy` / `antigravity-remote-*` / `datacloud` / `jupyter` 硬编码词条，绝对跳过 `.monaco-editor`、`.xterm`、文件树与 Git 视图。

3. **Nocturne Flux 墨曜流光 · IDE 专属深度适配美化**
   - 完整继承深空黑曜 Apple 液态玻璃、暖金琥珀 `0.6px` 亮丝输入框、苹果同心圆角模型选择器、星空推理滑块、折射切工水晶、侧栏任务四态呼吸灯、极夜北极光丝幕、流光刻度尺及全界面 **Songti SC 宋体统一排版**；
   - 内置 [`ide-overrides.css`](sidecars/nocturne-flux/ide-overrides.css) 窄侧栏适配层：自动移除桌面端红绿灯标题栏留白、模型弹窗自适应窄侧栏不裁切、流光刻度尺贴边紧凑不遮字；
   - 支持在「设置 → 外观」底部实时热调参数并独立持久化，源码/词典/配置变更 **1.5s 自动热重载**。

---

## 安装

插件目录名请保持为 `antigravity-ide-plugin`（避免与桌面端 `usage-monitor` 混淆），**无需 `npm install`**：

```bash
# macOS / Linux
git clone https://github.com/tiantutu798-bit/Antigravity-IDE-Plugin.git ~/.gemini/config/plugins/antigravity-ide-plugin
```

```powershell
# Windows PowerShell
git clone https://github.com/tiantutu798-bit/Antigravity-IDE-Plugin.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-ide-plugin"
```

### 启用与首次生效

1. 打开 Antigravity IDE 的 **Customizations → Plugins**，确认 **「Antigravity IDE 插件」** 已开启。
2. 首次安装或升级 IDE 后，可执行一次命令立即热注入并同步 100% 原生语言包（或重启 IDE 自动生效）：

```bash
node ~/.gemini/config/plugins/antigravity-ide-plugin/sidecars/ide-suite/cli.mjs inject
```

> **提示**：重启一次 Antigravity IDE 后，原生 100% 核心中文语言包（含 macOS 顶栏菜单、全部设置项与修复后的“关于”对话框）及 0 Token MCP 常驻守护将全部自动生效。

---

## 常用运维与测试命令

```bash
# 查看原生 NLS 与插件状态
node ~/.gemini/config/plugins/antigravity-ide-plugin/sidecars/ide-suite/cli.mjs status

# 立即单次热注入（全量汉化 + Nocturne Flux IDE 美化）
node ~/.gemini/config/plugins/antigravity-ide-plugin/sidecars/ide-suite/cli.mjs inject

# 无痕移除当前 IDE 窗口的动态注入
node ~/.gemini/config/plugins/antigravity-ide-plugin/sidecars/ide-suite/cli.mjs remove

# 强制同步 / 修复 100% 原生中文语言包
node ~/.gemini/config/plugins/antigravity-ide-plugin/sidecars/ide-suite/cli.mjs sync-nls

# 一键还原备份的原版中文语言包
node ~/.gemini/config/plugins/antigravity-ide-plugin/sidecars/ide-suite/cli.mjs restore-nls

# 运行自动化回归测试
node --test ~/.gemini/config/plugins/antigravity-ide-plugin/test/verify-ide-plugin.test.mjs
```

---

## 开源许可与致谢

本插件严格遵循 **[GNU General Public License v3.0 only (`GPL-3.0-only`)](LICENSE)** 开源发布，完整保留上游署名与声明于 [`NOTICE`](NOTICE) 与 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)：

- 光学美化与架构蓝本：[`tiantutu798-bit/Gemini-Nocturne-Flux`](https://github.com/tiantutu798-bit/Gemini-Nocturne-Flux)
- 核心光学 UI 上游：[`RMvdesi/obsidian-prism`](https://github.com/RMvdesi/obsidian-prism)
- 弹簧动效与基础切面：[`0DNANCY/agy-claude-style`](https://github.com/0DNANCY/agy-claude-style)（MIT）
- 星空推理滑块上游：[`LLYSH-HANNARI/antigravity-Codex-Claude-effort-slider`](https://github.com/LLYSH-HANNARI/antigravity-Codex-Claude-effort-slider)（MIT）
