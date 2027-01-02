# VS Code 安装与配置

[返回首页](../README.md) · [写作室通用指南](../WRITING-STUDIO.md) · [实验联动示例](../SCIENCE.md) · [桌面端](https://github.com/TobuChiri/tex-bilingual-writer-desktop)

## 安装或升级

1. 在 [GitHub Releases](https://github.com/TobuChiri/tex-bilingual-writer/releases/latest) 下载扩展名为 `.vsix` 的文件。GitHub 自动生成的源码 ZIP 供开发使用。
2. VS Code 桌面版 1.96 或更新版本中，按 `Ctrl+Shift+X`，点扩展视图右上角 **… → 从 VSIX 安装**。也可在下载目录执行下方命令。
3. 保存工作后按 `Ctrl+Shift+P` 执行 **Developer: Reload Window**。打开可信的本地工程文件夹和一份 UTF-8 的英文 TeX 文稿。
4. 从旧版迁移时检查扩展标识。当前为 `tobuchiri.tex-bilingual-writer`。如旧版使用其他标识，只启用一套插件。不同标识的密钥、历史和设置不会自动迁移。回退时选择同一标识的旧 VSIX。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\tex-bilingual-writer-4.0.3.vsix
code --install-extension .\tex-bilingual-writer-4.0.3.vsix
```

先核对发行页的 SHA-256 清单。扩展包已包含运行所需的写作室资源，普通用户无需运行 npm，也不需要安装桌面版。

## 模型和隐私

在命令面板搜索 **配置默认来源与 API**，选择一种来源并保存。“仅检查本机配置”不验证远程权限。使用 **隐私、历史与更新 → 用示例检查模型连接** 会向当前服务发送一组固定示例，可能产生费用，不读取论文作为测试材料。

| 来源 | 配置方式 |
| --- | --- |
| OpenCode Go | 在当前设备通过 DSH 完成本人授权，选择内置来源和可用模型。只使用对应服务的固定地址。订阅状态和可用模型以账号为准 |
| 自填兼容 API | 填 Chat Completions 基础地址、模型 ID 和必要的密钥。HTTPS 用于远程服务，HTTP 仅限本机回环。使用支持非流式 JSON 对象的模型，不确定推理参数时选默认值 |
| Codex CLI | 确认已安装并用自己的账号登录，`codex --version` 和 `codex login status` 可用。模型可留空，初次试用可选择低推理强度 |

自填密钥由 VS Code SecretStorage 按地址保存。不要在网址、模型名、工作区文件、源码、截图里包含密钥。更换服务后，请确认当前使用的地址和发送范围。可执行 **设置或清除当前 API 密钥** 删除当前地址的记录。

常规同步的上下文通过 `texBilingual.contextMode` 调整。

| 值 | 可能发送的范围 |
| --- | --- |
| `full` 默认 | 当前英文稿及中文对照、可识别的附表和修订依据。大型工程的处理受文件与请求长度限制 |
| `smart` | 标题、摘要、章节标题、所在章节、邻段及修订依据 |
| `quick` | 目标段、相关术语及修改依据 |

行内建议只使用目标段，启用后可能在保存前发出请求。写作室的跨句修订另用所选段的当前及历史双语内容、目标范围和术语。若不希望助手联网，请使用 **暂停两端的模型调用**，并停用不需要的自动触发项。该开关不控制其他插件或浏览器。

## 写作时的操作

| 目的 | 方法 |
| --- | --- |
| 从英文稿起步 | 单独一行写 `% 中文对照`，下方各行中文以 `%` 开头，紧跟英文正文。也可批量选择最多 24 段建议中文注释 |
| 一段或多段 | 光标停在对照组中，点“同步本段”或按 `Ctrl+Alt+Y`。也可选中多个对照组，在预览中逐段审阅 |
| 有意整段改写 | “按中文重译本段”支持主动重译普通段落。摘要使用“按中文重译摘要并预览”。重译后仍要核对数字、术语和引用 |
| 保护手改 | 先保存手写英文，再改中文。查看“英文有独立修改”与所选句子，需要时用“双语合并与冲突处理”。只有确认当前两侧已对齐时才重置保护 |
| 分段选择 | 在差异页使用“逐段审阅、修改与重译”。选择要写入的段落，核对新旧内容与词数 |
| 英文选区 | 选中英文使用“AI 修改选中的英文”。可润色、精简或补充要求，写入前核对预览 |
| 自行处理中文稿 | `syncChinese` 默认关闭。已配对的稿件可用“更新中文稿”。其他稿件用写作室的中文稿导出 |
| 查看原因 | 搜索“查看最近校验详情”。默认 `review` 模式对数字和术语变化给出提示。命令、公式、引用及结构变化需要作者处理 |

下面是一种可选设置。它把常规同步范围缩小到目标段，只在主动保存时汇总。可在用户设置中逐项调整，切勿加入密钥。

```json
{
  "texBilingual.contextMode": "quick",
  "texBilingual.autoSuggest": true,
  "texBilingual.inlineSuggest": false,
  "texBilingual.syncChinese": false,
  "texBilingual.doubleClickToPdf": true,
  "texBilingual.validationMode": "review",
  "texBilingual.liveWordCount": true,
  "texBilingual.pageLimit": 0,
  "[latex]": { "editor.wordWrap": "on" }
}
```

## PDF、项目和文献

常规编译按钮、PDF 预览和双击定位使用 [LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop)。请先安装 TeX Live 或兼容工具链，按文稿准备相应引擎与 BibTeX 或 Biber。若使用 MiKTeX，请额外检查 Perl、latexmk 和 TeXcount 能否从 PATH 运行。启用编译前先确认工程可信。

1. 从主稿编译，确保生成对应的 `.synctex.gz`。子文件可用 `% !TeX root = ../main.tex` 指明主稿。带文献的工程可用 latexmk 或有多轮排版的完整配方。
2. 在另一栏打开编译得到的 PDF，双击源文件中的正文词语。注释、键盘选择和无定位信息的文稿可能无法触发。快速拖选单词偶尔也会触发，可关闭 `doubleClickToPdf`。
3. PDF 返回源码由 LaTeX Workshop 处理。希望双击返回时，可将 `latex-workshop.view.pdf.internal.synctex.keybinding` 设为 `double-click`。
4. 通过 **工程设置、诊断与补全** 另行检查工具、错误位置和工程词数。写作室的设置不会改动 LaTeX Workshop 的配方。

“写作工具”里还可以从本地 BibTeX 库插入引用、连接 Zotero 导出的文献文件、管理图片、编辑简单表格、添加批注与待办。PDF 对比工具需要 `pdfinfo` 和 `pdftoppm`。

## 备份、撤回与导出

- VS Code 的自动快照默认合并 5 分钟内的保存，自动版本最多 60 份并受总容量限制。快照和批注位于扩展的本地存储，可能含有正文。写作室的双端加密历史另行管理。请勿分享整个 VS Code 用户目录。
- “保存命名版本”记录磁盘中能识别的工程文件。先保存相关文档，再检查快照清单。使用“历史版本与恢复”对比、恢复文件或一段文字。恢复前要确认预览，系统另存一份恢复前版本。
- 数值联动可直接改动多个磁盘文件。先保存并核对来源、行号和单位，勾选确认后再写入。若文稿已被其他程序改动，请重新扫描。
- 导出投稿工程时，请另外检查匿名信息、图片与 PDF 元数据、未引用的文献和附件。在干净目录中重新编译并检查版面。导出工具不会自动投递。

## 开发与测试

测试使用虚构样例，不需要私人账号。源码内已有插件独立运行所需的 Webview。使用 Node.js 22.18.0 或兼容新版，在仓库根目录运行以下命令。

```powershell
npm.cmd test
npx.cmd --yes @vscode/vsce@4.1.1 package --no-dependencies --skip-license --out tex-bilingual-writer-4.0.3.vsix
```

共享的写作室界面和数据逻辑可按 [双端构建说明](https://github.com/TobuChiri/tex-bilingual-writer-desktop/blob/main/docs/BUILD.md) 更新。请勿将本机 API 配置、真实文稿、自动备份或测试用户目录加入安装包。
