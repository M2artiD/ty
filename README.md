# ty · Team Yield

在一个本地窗口里组织多个 AI 助手。把任务交给规划师、执行者和审查员并行处理，或让多个账号围绕同一议题提案、互评，最后生成纪要。

## Windows 便携版

从 [Releases](https://github.com/M2artiD/ty/releases) 下载 Windows ZIP，安装 Node.js 22.13 或更新版本。解压后进入含 `ty.cmd` 的目录，执行 `.\ty.cmd --desktop --demo` 即可离线体验。打开工作区选择实际项目，确认接收模型和资料后再使用真实调用。

## 从源码启动

需要 Node.js 22.13 或更高版本、npm 和 Git。Windows 上可使用 PowerShell，在仓库根目录运行以下命令。

```powershell
npm ci --ignore-scripts
npm run build
node cli.mjs --desktop --demo
```

离线演示使用固定示例，不需要模型账号。GUI 默认只监听本机。独立窗口优先支持 Windows 的 Edge 或 Chrome，其他环境使用默认浏览器。关闭窗口前请先导出需要保留的对话。

| 用途 | 命令 |
| --- | --- |
| 独立窗口，当前目录作为工作区 | `node cli.mjs` |
| 只显示当前版本 | `node cli.mjs --version` |
| 另开独立会话 | `node cli.mjs --new-window` |
| 检查本地运行环境与界面版本 | `node cli.mjs doctor` |
| 查本项目的任务、恢复记录和用量 | `node cli.mjs tasks` |
| 同一场会话保留终端和浏览器 | `node cli.mjs --gui` |
| 纯文字终端 | `node cli.mjs --cli` |
| 预览分工和调用次数 | `node cli.mjs --mode meeting --dry-run` |
| 仅查询 Codex 账号及额度 | `node cli.mjs --codex-status all` |

Windows 可将 `node cli.mjs` 换成 `.\ty.cmd`。如需在其他项目目录使用 `ty`，可把此仓库根目录加入个人 PATH。仓库不自动修改系统配置。

## Codex 多账号

安装 [Codex CLI](https://developers.openai.com/codex/cli/)，确保当前终端能执行 `codex --version`。打开 **Codex 多账号 → 管理账号**，填写别名后按需选择登录方式。

1. 点击「用 OpenAI 登录」，或点击「复制登录链接」并粘贴到同一台电脑的另一个浏览器或无痕窗口。
2. 在官方页面核对身份，完成授权。添加下一个账号时使用新的别名，依次授权。每个命名账号有独立的本地配置目录。
3. 点击「测活」或「全部测活」，查看登录类型、可获得的套餐、剩余比例、重置时间与点数。查询不提交推理请求，不能保证某个模型一定可调用。API Key 账单请在对应服务查看。
4. 切换到「多账号会议」，选 2 或 3 个账号，输入议题。真实会议会消耗模型额度。

登录和额度功能使用 [Codex App Server](https://learn.chatgpt.com/docs/app-server) 的本机标准输入输出接口。登录链接包含临时授权参数，请勿分享。窗口会在完成、取消或超时后停止提供该链接，系统剪贴板可能继续保留它。

## 跨助手交接

在同一项目中打开「对话交接」，预览并编辑本机 Codex 和 Claude Code 对话，再带入蜂群。完成后可手动保存交接单，或者在运行前开启「自动留痕」。交接单包括角色分工、执行阶段、工具类别、用量和结果摘要。

使用 `node cli.mjs bridge open codex` 或 `node cli.mjs bridge open claude` 临时接入只读 MCP 工具。ACP 客户端可用 `node cli.mjs bridge acp --demo` 试运行文本蜂群。项目不会附带个人对话或交接单。

## 本地项目记忆与团队

常用分工可保存为工作流预设，并显式预览、导入和套用。项目记忆在本机按工作区保存，不会自动发送给模型。

## 附件与共享技能

- 支持 PDF、ZIP、JPG、PNG、WebP、文本和代码。解析需 Python 3.10+、PyMuPDF 和 Pillow，建议使用虚拟环境。使用 `python -I -c "import pymupdf, PIL"` 验证。图片需要支持视觉输入的模型。
- 技能默认按手动选择加载。按角色自动选择需要另行配置本机 `~/.agent` 的共享技能、路由清单与摘要，本仓库不附带私人技能库。每个参与自动选择的角色会多发起一次只读模型请求。
- CLI 与模型接口沿用各自的账号和网络配置。真实模型的严格 HTTP/1.1 模式需要可用的本机代理。

严格模式下，可在启动前设置本机代理环境变量 `HIVE_PROXY`。使用控制面板配置 API 服务或已登录的 CLI。用 `ty tasks` 查询当前项目的任务状态。关窗前请导出需要保留的正文。

## 安全与声明

仅在可信本机项目使用，不要公开本机服务端口。内置书房背景与角色头像由 AI 生成。请阅读 [安全与隐私](SECURITY.md) 和 [第三方声明](THIRD_PARTY_NOTICES.txt)。本项目与所支持的模型供应商无隶属关系。
