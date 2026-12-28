# TeX 中英写作助手

修改英文 LaTeX 稿里的中文对照注释，先预览英文差异，再决定是否写入。支持单句同步、整段重译、行内建议、编号列表、词数统计和 PDF 预览。可以只维护英文稿，需要时再更新中文稿。

**[下载 v3.2.0 安装包](https://github.com/TobuChiri/tex-bilingual-writer/releases/download/v3.2.0/tex-bilingual-writer-3.2.0.vsix)**　·　[版本与校验文件](https://github.com/TobuChiri/tex-bilingual-writer/releases)　·　[英文示例](example/main.tex)　·　[中文示例](example/chinese.tex)

**3.2 新功能**　从底部「写作工具」或编辑器右上角的书本图标打开[本地写作工具](#本地写作工具)。在英文差异页点「逐段审阅」选择要写入的段落。还可以[双击正文定位 PDF](#双击正文定位-pdf)，保存命名版本、管理批注、编辑图表、比较两版 PDF，并在本地验证和导出投稿副本。

## 使用效果

### 改写正文：先审阅差异，再写入英文

在示例中把第二句中文对照从「每张图像都通过了检查。」改为「只有一张图像未通过检查。」，按 **Ctrl+Alt+Y**（macOS 为 `Cmd+Alt+Y`）或点 **同步本段**。模型只重写受影响的第二句：`Each image passed the check.` → `Only one image failed the check.`，第一句 `We checked 12 images.` 保持不变。

左右分栏中，红色是原英文，绿色是模型建议。确认后点底部的 **写入英文** 才会应用到稿件；点 **放弃** 保留原英文。

![真实操作演示：把中文对照的第二句改成“只有一张图像未通过检查”，触发同步预览，模型给出英文改写差异，确认后写入英文。](docs/demo.gif)

*实录使用仓库自带的虚构示例，在 Windows 桌面版 VS Code 中通过 `deepseek-v4.1-flash` 生成改写建议。实际输出可能随模型、服务版本和设置变化。*

### 行内建议：不离开正文，按 Tab 接受

开启「行内建议」后，同样修改第二句中文并停顿约 1.5 秒，插件会在英文原句上直接标出修改建议：红底为拟替换的原词，绿底和箭头为建议内容。按 `Tab` 接受，按 `Esc` 放弃，也可点击英文原句上方的命令。可在命令面板运行「切换行内英文建议」，或在设置中启用 `texBilingual.inlineSuggest`，详见[可选工作区配置](#6-可选工作区配置)。

![真实操作演示：开启行内建议后修改中文正文，英文原句处直接出现红绿修改建议，按 Tab 接受。](docs/inline-demo.gif)

*实录使用同一虚构示例；按 `Tab` 后底部显示“已接受本段英文 · Ctrl+Z 可撤销”。行内建议只修改英文编辑缓冲区，不替代“先审阅差异，再写入英文”的确认流程。*

**[下载插件](https://github.com/TobuChiri/tex-bilingual-writer/releases/latest)** · [安装](#2-安装与升级) · [选择模型](#3-配置默认来源与-api) · [五分钟上手](#4-五分钟上手) · [工作区设置](#6-可选工作区配置)

## 1. 环境依赖

| 功能 | 环境要求 |
| --- | --- |
| 安装与运行 | VS Code 桌面版 1.96 或更高版本；打开受信任的本地文件夹；稿件使用 UTF-8 编码 |
| AI 翻译 | 以下三种来源任选一种：通过当前用户的 DSH 凭据使用的 OpenCode Go 订阅、OpenAI 兼容 API，或已登录的 Codex CLI |
| 词数统计 | `texcount` 可直接运行。缺少时不影响安装、翻译和同步，只是不显示词数 |
| 编译与 PDF 预览 | [LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop) 和 TeX 发行版。推荐 TeX Live，并确保 `latexmk`、`pdflatex`、`xelatex` 及稿件所需宏包可用 |
| PDF 比较和投稿验证 | PDF 信息和渲染需要 `pdfinfo`、`pdftoppm`。投稿验证还需 `latexmk` 和相应 TeX 引擎 |
| 编译自带示例 | 中文示例需要 XeLaTeX、ctexart 和可用的中文字体；英文示例使用 pdfLaTeX |
| 从源码打包 | Node.js 22、npm 和 `@vscode/vsce`。仅安装 VSIX 时无需单独安装 Node.js、Python、Git 或 CUDA |

当前版本在 Windows 桌面版 VS Code 上完成实测。Codex CLI 的可执行文件查找针对 Windows 的 `codex.exe`，会检查 PATH、Codex 默认安装目录和兼容扩展的内置路径；其他操作系统建议先使用 OpenAI 兼容 API。macOS、Linux、WSL 和远程扩展宿主尚未验证。不支持虚拟工作区（如网页版）和非受信任工作区。

## 2. 安装与升级

> **从 2.x 或更早版本迁移**　3.0 更换了扩展标识。请先在扩展列表中禁用旧版，避免同一文稿出现两套按钮。安装新版后，在「配置默认来源与 API」中重新选择来源。自填密钥需要重新录入，旧版的密钥和同步历史不会自动迁移。需要保留原工作区偏好时，按第 6 节在新设置前缀下重新设置。

1. 从 [GitHub Releases](https://github.com/TobuChiri/tex-bilingual-writer/releases/latest) 下载 `tex-bilingual-writer-3.2.0.vsix` 和 `SHA256SUMS.txt`。需要示例时可下载 Source code 压缩包并解压。
2. 在下载目录打开 PowerShell，执行第一条命令，将结果与校验文件对照。第二条命令用来安装或升级。
3. 也可以按 `Ctrl+Shift+X`，点扩展视图右上角「…」→「从 VSIX 安装」，选择下载的文件。详见 [VS Code 安装说明](https://code.visualstudio.com/docs/configure/extensions/extension-marketplace)。
4. 保存正在编辑的文件，按 `Ctrl+Shift+P` 或 F1，执行 `Developer: Reload Window`。搜索「TeX 中英写作助手」并核对版本。
5. 在「文件 → 打开文件夹」中选择可信任的论文目录。首次使用推荐先复制本仓库的 `example` 文件夹，打开其中的 `main.tex`。只打开单个文件时，保存翻译和行内建议可能无法启用。

```powershell
Get-FileHash .\tex-bilingual-writer-3.2.0.vsix -Algorithm SHA256
code --install-extension .\tex-bilingual-writer-3.2.0.vsix --force
```

若终端找不到 `code`，用图形界面安装即可。要使用词数或编译功能，在 VS Code 终端逐项检查所需工具。修改系统 PATH 后请完全退出并重新打开 VS Code。

```powershell
texcount -version
latexmk -v
pdflatex --version
xelatex --version
```

> **Windows 与 MiKTeX**　MiKTeX 的 `latexmk`、`texcount` 需要可用的 Perl。若版本检查提示找不到 `perl`，请安装 Perl 并让 VS Code 读取到更新后的 PATH，或改用 TeX Live；也可为 LaTeX Workshop 配置直接调用 `xelatex` / `lualatex` 的配方绕开 `latexmk`。没有可用的 `texcount` 时插件仍可安装和翻译，只是不显示词数。

## 3. 配置默认来源与 API

按 `Ctrl+Shift+P`，搜索 **TeX 中英写作助手 → 配置默认来源与 API**。在英文稿中也可以点右上角的插头图标或从右键「TeX 写作工具」进入。选好来源后，点「仅检查本机配置」，然后点「保存为默认来源」。检查操作不保存、不上传论文、也不验证远程调用权限。

### A. OpenCode Go · DSH 凭据

- 先在运行 VS Code 的电脑上使用 DSH 客户端完成授权。插件读取当前用户 DSH 凭据文件中 `refs` 下的 `OPENCODE_GO_API_KEY` 简单标量，同时兼容旧拼写 `OPENCODEGO_API_KEY`。若 DSH 客户端使用其他存储方式，可改用方案 B。
- 选择内置的 OpenCode Go 来源。该来源固定使用公开官方地址，运行时从本机读取凭据，不能把订阅密钥转发至自定义地址。
- 选择订阅实际支持的模型。模型框既可选预置值也可输入 ID。DeepSeek 可先用 `none` 关闭思考。保存后用示例验证。
- 读取失败时，检查 VS Code 是否运行于已登录 DSH 的同一操作系统账号下。请勿把凭据文件复制进项目。

### B. 自填 API · OpenAI 兼容接口

1. 选「自填 API」，先填基址，例如 `https://example.org/v1`（示意地址），再填密钥。插件自动补齐 `/chat/completions`。填写完整 Chat Completions 地址时会去除重复路径。
2. 远程要求 HTTPS，本机回环可用 HTTP。地址中不要含用户名、密码、密钥、查询参数或片段。密码框只填密钥本身，不加 Bearer 前缀。
3. 选择或填写完整的模型 ID。服务需支持 Chat Completions、`json_object` 格式和非流式输出。不确定推理参数兼容性时选 `default`。
4. 密钥保存在 [VS Code SecretStorage](https://code.visualstudio.com/api/references/vscode-api#SecretStorage)，按基址区分。界面不会回显密钥。同一地址留空可沿用已保存的密钥，切换地址会清空尚未提交的密码框。
5. 如需删除已保存密钥，在对应基址生效时运行「设置或清除当前 API 密钥」，选择清除。密钥仅保存在当前设备的 VS Code SecretStorage，不会随安装包或工作区设置迁移，在其他设备上需要重新设置。

### C. Codex CLI · 本机登录

先安装并登录 Codex CLI，确认 `codex --version` 和 `codex login status` 正常运行。选择「Codex CLI · 本机登录」，模型 ID 可留空，强度可先用 `low`。配置页的检查只确认可执行文件能否找到。插件使用临时目录、只读沙箱和结构化输出，要求 CLI 支持 `exec`、`--ignore-user-config`、`--ephemeral` 和 `--output-schema`。旧版参数不兼容时请升级 CLI 或切换来源。

用户设置保存来源、基址及模型等非密钥字段。请勿将密钥填进工作区设置、模型 ID、源码或截图。安装包只包含通用适配代码和公开预设，不包含个人凭据、登录会话、用户配置或同步历史。当前扩展标识为 `tobuchiri.tex-bilingual-writer`，设置前缀为 `texBilingual`。

## 4. 五分钟上手

每组从独立的 `% 中文对照` 开始。每行中文都以 `%` 开头，后面紧接一行英文。组内不留空行，长段落可开启编辑器的自动换行显示。

```tex
% 中文对照
% 我们检查了 12 张图像。
% 每张图像都通过了检查。
We checked 12 images. Each image passed the check.
```

- **验证本地编辑**　打开示例 `main.tex`，把上面注释中的 12 改成 14，光标留在组内。点击「同步本段」或按 `Ctrl+Alt+Y`（macOS 用 `Cmd+Alt+Y`）。预期只改变英文数字。这个例子优先走本地替换，不能证明模型已连通。
- **验证模型**　把第二句改为「只有一张图像未通过检查。」点「重译本段」，查看两句英文是否完整。此操作会向所选服务发送内容并可能产生费用。点击「写入英文」才会写回，点「放弃」保留手动输入的注释。
- **验证 PDF**　点底部「编译」，完成后点「预览 PDF」。需要切换引擎时运行 `LaTeX Workshop: Build with recipe`。也可在示例目录分别运行 `latexmk -pdf main.tex` 和 `latexmk -xelatex chinese.tex`。

目前英文文件名限定为 `main.tex` 和 `comparison.tex`。附表的全文计数需主稿使用 `\input{comparison}` 引入它。独立中文稿可选，文件名分别为 `chinese.tex` 和 `comparison_zh.tex`。要联动时请保持标题之后各段落和环境结构对应。「检查模型配置与段落配对」还会检查中文稿，只有英文稿时请用配置页的本机检查。

## 5. 写作操作

| 需求 | 用法 |
| --- | --- |
| 改一处表达 | 「同步本段」优先精确替换和句子级编辑。句子无法可靠对应时会请求整段，仍要求模型保留无关英文 |
| 从中文重新写整段 | 光标放在普通对照组中，点「重译本段」或运行「按中文重译本段」。即使没检测到修改也能主动重译。根据当前中文翻译整段，保留必要公式、引用、命令和列表结构 |
| 改摘要 | 在 `abstract` 环境的对照组内显示「按中文重译摘要」，适合纯文字摘要。含复杂公式时可用普通同步或命令面板里的「按中文重译本段」 |
| 处理多段 | 选中最多 8 组，按同步快捷键。开启保存翻译后，主动按 `Ctrl+S` 汇总待处理注释。定时自动保存不触发保存审阅 |
| 边写边看 | 开启行内建议，修改注释后停顿约 1.5 秒。按 Tab 接受、Esc 放弃，或点段落按钮。接受后可按 Ctrl+Z 撤销。开启保存翻译时主动保存优先 |
| 编号列表 | 分行写 2 至 8 条连续编号的 `% 1. …`、`% 2. …`，点「拆为编号列表」。英文有对应编号时本地拆分，仅有可识别的贡献引导句时可调用模型逐条补全。之后每条 `\item` 各有一组对照 |
| 查看词数 | 底部显示全文和当前英文段落的词数，差异页可比较改前与改后。使用本地 TeXcount，包含正文、标题和题注 |
| 更新中文稿 | 默认关闭联动。点击「更新中文稿」汇总改动并确认后写入。行内建议只修改英文 |

### 双击正文定位 PDF

编译时启用 `-synctex=1`，再用 LaTeX Workshop 把对应 PDF 打开在另一栏。在 `main.tex` 或 `chinese.tex` 中双击正文单词或汉字，预览会跳到相应位置，左侧仍保留选词。两个对照表子文件也可定位到各自主稿。设置里搜索 `texBilingual.doubleClickToPdf` 可随时关闭。

助手根据鼠标选词判断双击，快速拖动恰好选中一个词时也可能触发。注释和键盘选词不会触发。定位依据上次编译生成的 `.synctex.gz`，长段落或公式可能只定位到附近。若大幅改动过正文，请先重新编译。反向跳转可将 `latex-workshop.view.pdf.internal.synctex.keybinding` 设为 `double-click`。

## 本地写作工具

打开受信任的本地论文目录，在 `main.tex`、`chinese.tex` 或对应的 `comparison.tex`、`comparison_zh.tex` 中点击底部「写作工具」。窗口较窄时也可点编辑器右上方的书本图标，或在命令面板搜索「TeX 中英写作助手」。选择文稿后再操作，图表编辑也支持其他本地 TeX 文件。

| 想做什么 | 入口和操作 |
| --- | --- |
| 批量采纳翻译 | 在差异页点「逐段审阅」。先勾选要保留的段落，确认后看到新的差异和词数，再点「写入」。未选项不会修改原文。普通英文建议可以手改，也可以重译其中几段并给出本次要求。 |
| 直接改英文 | 选中正文，右键「AI 修改选中的英文」，选择润色、精简、解释、语法或自定义。最多 8 个正文行。选中完整对照段落可选同时重写上方中文注释，独立中文稿保持不变。按选区修改时只发送选中的英文片段与要求，逐段重译则发送所选原文、中文注释及上次建议。两者使用现有模型配置，先预览再决定。 |
| 留下修改意见 | 右键「添加批注或待办」。在「批注与待办清单」中定位、回复、改类别、重新关联或解决。定位精确时可选择把批注作为英文修改要求，确认发送前请检查选区和要求。 |
| 保存里程碑 | 「保存命名版本」记录磁盘上的本地源码和识别到的图片，可选保留当前编译的 PDF。请先保存、编译，检查快照清单。通过「历史版本与恢复」对比、恢复当前文件或某一对照段，或导出到新目录。恢复前先保存当前编辑，确认差异后自动留下恢复前版本。 |
| 核对全文 | 「检查全文一致性与文献」在本地扫描主稿及可识别依赖，点击条目跳转。关注中英文数字、术语变体、缩写、常见指标、交叉引用和文献。数字检查采用规则，公式、文字数字、宏和不同实验条件都可能导致漏报或误报。 |
| 查找文献 | 「搜索本稿或本地库并插入引用」可按键、标题、作者或已有 DOI 检索。支持本稿 BibTeX 和手写 bibitem。可选择 Zotero 自动导出的本地 .bib，使用时重新读取。外部文献仅导入有 .bib 的稿件，确认后附加到第一个文献库，并插入引用。只连接可信的库，可随时断开。 |
| 图表 | 「可视化编辑或插入表格」支持从表格软件粘贴、新建三线表，或在现有简单表内编辑同尺寸数据。合并单元格、跨行和复杂宏保留源码编辑。图片可从按钮插入，也可在正文空白行拖入本机 PDF/PNG/JPEG 或粘贴 PNG/JPEG。新建图片需 graphicx，三线表需 booktabs。图片管理提供缩略图、标签和引用位置，宏引用需人工核对。 |
| 编译与对比 | 支持公式预览、打开大纲、清理缓存重编译、无图草稿和 PDF 对比。草稿在 `preview-vscode/draft` 下生成，用边框占位。标准稿使用 pdfLaTeX，中文稿使用 XeLaTeX。对比时先选旧版，再选新版。着色显示像素差异，排版变化也会着色。 |
| 准备投稿 | 「投稿前检查」读取上次编译产物，列出页数、引用、批注、常见警告及依赖信息。「验证并导出投稿 ZIP」只处理副本，清理 TeX 注释，按依赖清单独立编译，可附 PDF。不会自动投递。请核对图片、PDF 元数据及文件清单。整份 .bib 会被保留，部分隐私字段会阻止打包。 |

### 本地数据与设置

- 自动历史为源码版本。默认合并 5 分钟内连续保存，最多 60 个自动版本且限制自动快照总容量。命名版本和恢复前保护版本长期保留。历史、批注和快照文件存放在 VS Code 扩展本地存储 `globalStorage/<扩展标识>/papers` 下，按项目目录区分。换目录或换扩展标识后不会自动关联。重要版本请另行导出备份。
- 在设置中搜索 `texBilingual`。可分别调整 `showWorkbench`、`autoHistory`、`historyInterval`、`historyLimit`、`showTaskHints`、`localGrammar`、`imageDrop`、`doubleClickToPdf`。其余工具按需运行。`pageLimit` 默认 0，仅在投稿相关操作中检查，不干预平时翻译和保存。
- 建议安装 Code Spell Checker 和 LaTeX Workshop。内置英文提示仅覆盖部分常见规则。可在工作区开启 `latex-workshop.linting.chktex.enabled`、`latex-workshop.view.outline.sync.viewer`，按需要配置 CSpell 的专业词汇与忽略规则。草稿和投稿验证需要在 PATH 中找到 `latexmk`、相关 TeX 引擎；PDF 工具需要 `pdfinfo` 和 `pdftoppm`。请只编译可信的项目。
- 自动历史、批注、文献检索、图表、规则检查和打包均在本地处理。原有保存翻译和行内建议仍由各自开关控制。如需完全离线，请关闭自动翻译、行内建议，避免调用联网模型。

## 6. 可选工作区配置

插件初始设置为手动同步、行内关闭、独立中文稿联动关闭、`full` 上下文。下面这份可选设置改为主动保存翻译和 `quick` 上下文，可合并到工作区设置 JSON。想同时使用行内建议时将 `inlineSuggest` 设为 `true`。多根工作区的行内开关和延迟请写入 `.code-workspace` 的 `settings` 中。

```json
{
  "texBilingual.autoSuggest": true,
  "texBilingual.inlineSuggest": false,
  "texBilingual.inlineDelay": 1500,
  "texBilingual.contextMode": "quick",
  "texBilingual.preferLocalEdits": true,
  "texBilingual.sentenceFirst": true,
  "texBilingual.syncChinese": false,
  "texBilingual.doubleClickToPdf": true,
  "texBilingual.autoHistory": true,
  "texBilingual.pageLimit": 0,
  "texBilingual.showLens": true,
  "texBilingual.liveWordCount": true,
  "texBilingual.showWordCount": true,
  "texBilingual.validationMode": "review",
  "[latex]": { "editor.wordWrap": "on" }
}
```

### 发送范围与数据保护

- `full` 会向所选模型提供论文内容与中文对照，包含引用的附表。`smart` 提供标题、摘要、所在章节和邻段。`quick` 只提供目标段落、术语和修改信息。行内建议仅使用目标段落，可能在保存前发送。对保密稿件请先确认你有权限使用对应模型服务。
- `review` 提示数字、百分比和保护术语变化，`strict` 额外拦截部分变化。公式、引用与文件结构仍受保护。英文百分号应写作 `61.7\%`。遇到拦截请运行「查看最近校验详情」。
- 为识别删除及逆向修改，插件会在本机扩展存储中保留部分近期注释和英文记录。差异页、输出面板可能出现原文，分享日志前请去掉敏感内容。

## 7. 常见问题

| 现象 | 检查项 |
| --- | --- |
| 没有段落按钮 | 确认文件名、语言模式和工作区信任状态。将光标放在中文或对应英文行，确认 `editor.codeLens` 和 `texBilingual.showLens` 已开启 |
| 保存没有反应 | 检查保存翻译开关，主动按 Ctrl+S。仅编辑英文、中文没有变化、正在审阅或改变了段落分组时可用手动同步 |
| 401、403、429 | 检查基址、密钥、模型权限、额度与频率限制。配置页检查通过不代表远程鉴权成功 |
| 模型返回格式错误 | 确认服务支持 JSON 对象和 Chat Completions。自定义 API 可先把推理强度设为 `default` |
| 中英文无法配对 | 核对标题之后的正文行、列表、环境结构，或关闭中文联动，先修改英文 |
| 编译或计数失败 | 在终端验证 TeX 工具和 PATH。从右键「TeX 写作工具」查看编译日志 |

## 8. 从源码测试与打包

以下命令在仓库根目录运行。测试用例使用虚构内容和内存中的临时值，不需要真实密钥。VSIX 包含运行代码、插件清单、说明文档和两张示例动图。示例源码与测试保留在源码仓库中。

```powershell
npm test
npx --yes @vscode/vsce@3.9.2 package --no-dependencies --allow-missing-repository --skip-license --out tex-bilingual-writer-3.2.0.vsix
```
