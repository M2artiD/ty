# ty · Team Yield 2.5.0-preview.1

在一个本地窗口里组织多个 AI 助手。把任务交给规划师、执行者和审查员并行处理，或让多个账号围绕同一议题提案、互评，最后生成纪要。

本版加入四种[高级执行模式](#高级执行)和[本机技能同步](#附件与共享技能)。任务中心可筛选需关注的运行，分别显示执行、检查和复核结果。建议用离线演示先熟悉分工、用量和接续操作。

## Windows 便携版

从 [Releases](https://github.com/M2artiD/ty/releases) 下载 Windows ZIP，安装 Node.js 22.13 或更新版本。解压后进入含 `ty.cmd` 的目录，执行 `.\ty.cmd --desktop --demo` 即可离线体验。打开工作区选择实际项目，确认接收模型和资料后再使用真实调用。

可用 `Get-FileHash -Algorithm SHA256 .\ty-2.5.0-preview.1-windows.zip` 与发布页上的 SHA-256 进行比对。也可以使用同一发布页的 `Install-Ty.ps1` 安装到独立目录，详见版本说明。启动前运行 `.\ty.cmd --version` 和 `.\ty.cmd doctor`，可以核对实际入口、界面资源和可选工具。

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

## 高级执行

主控制台点击 **高级执行**，可选择动态蜂群、深度复核、流程编排和长期协作。预览调用上限与接收账号后，点「选用此模式」并另行发送。四种模式都不自动带入对话历史。

```powershell
node cli.mjs swarm --demo -p "拆解并核验需求"
node cli.mjs boost --rounds 2 --demo -p "审查方案"
node cli.mjs run-workflow --demo -p "运行示例工作流"
node cli.mjs teamwork --milestones 2 --pause-after 1 --demo -p "按阶段交付"
node cli.mjs --team-runs
```

| 交互命令 | 用法 |
| --- | --- |
| `/swarm-plus 目标` | 依赖就绪的成员并行工作，分享留言，经核验后交付。可增加 `--exchange` 让每席回应同伴。原 `/swarm 议题` 仍为会议别名。 |
| `/boost --rounds 3 目标` | 初稿经反例审查和独立抽查，两方都通过才交付。有意见时带着反馈修订，到达上限仍未通过则停止。 |
| `/run-workflow 目标` | 在 GUI 编辑依赖、判断条件和复核循环。终端用 `/run-workflow --workflow "文件.json" 目标` 读取已导出的配置，或用 `--workflow-example` 查看模板。只支持声明式 JSON。 |
| `/teamwork --milestones 2 目标` | 监督员、经理和执行成员分阶段推进，每个里程碑须经三方核验。用 `/pause` 在本批结束后暂停，`/stop` 请求立即停止。 |

长期协作只接收文字目标，会按项目在本机明文保存目标、审批和阶段结果。用 `--team-report 编号` 查看结果，`--continue-team 编号 --demo` 接续演示。真实任务需去掉 `--demo`，使用原来的账号和配置。用 `--interval 86400` 间隔一天继续，需要电脑和服务一直运行。关机后需手动接续，旧写权限不会恢复。回执不明时请先核对上游记录，重试可能重复计费。

首次使用请先用 `--dry-run --json` 查看调用上限和接收账号。用 `--max-calls` 限制整个任务的调用数，用 `--token-budget` 在每批前检查已上报的用量。已发送的并行请求仍可能超出阈值。角色可使用相同的账号或模型，文字核验不能代替实际测试。主 GUI 只读。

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

「技能管理」打开和回到前台时重新扫描，打开期间每 12 秒刷新。点击「同步到 .agents」可逐项审核 Claude Code 或 Codex 新增的本机技能。确认后，ty 先备份原目录，再将共享源放入 `~/.agent/skills`，为 `.agents/skills` 和 Claude Code 建立同名链接。已有同名冲突、系统内置和专用入口不会被覆盖。在终端可用 `ty skills scan` 只读查看候选。

1. 在终端运行 `node cli.mjs skills scan`，用 `node cli.mjs skills preview claude 技能名` 查看正文和资源。来自 Codex 的技能将 `claude` 换成 `codex`。
2. 确认需要共享时，运行 `node cli.mjs skills sync claude 技能名`，复查内容后在交互终端输入完整技能名。预览后内容有变动时，需要重新确认。
3. 打开「技能管理」，将共享技能分配给需要的角色，再选「高级执行」。例如仅分配给「审查」时，ty 只向这个角色提供正文。技能输出可能作为工作结果传递给其他成员。
4. 重新打开 Teamwork 时，先选回原先的角色、账号、手动技能和自动选择设置。已确认的自动选择会再次校验。若技能发生变化，ty 会保留进度并阻止按新内容继续执行。

- 支持 PDF、ZIP、JPG、PNG、WebP、文本和代码。解析需 Python 3.10+、PyMuPDF 和 Pillow，建议使用虚拟环境。使用 `python -I -c "import pymupdf, PIL"` 验证。图片需要支持视觉输入的模型。
- 技能默认按手动选择加载。按角色自动选择需要另行配置本机 `~/.agent` 的共享技能、路由清单与摘要，本仓库不附带私人技能库。每个参与自动选择的角色会多发起一次只读模型请求。
- CLI 与模型接口沿用各自的账号和网络配置。真实模型的严格 HTTP/1.1 模式需要可用的本机代理。

严格模式下，可在启动前设置本机代理环境变量 `HIVE_PROXY`。使用控制面板配置 API 服务或已登录的 CLI。用 `ty tasks` 查询当前项目的任务状态。关窗前请导出需要保留的正文。

## 安全与声明

仅在可信本机项目使用，不要公开本机服务端口。内置书房背景与角色头像由 AI 生成。请阅读 [安全与隐私](SECURITY.md) 和 [第三方声明](THIRD_PARTY_NOTICES.txt)。本项目与所支持的模型供应商无隶属关系。
