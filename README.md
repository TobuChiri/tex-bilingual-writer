# TeX 中英写作助手 · VS Code

**改中文注释，审阅对应的英文修改，保留自己已经写好的句子。** 在 VS Code 内完成跨句修订、实验数字核对、PDF 定位和投稿副本导出。文件仍是普通 LaTeX 工程。

[下载插件 4.0.3 · VSIX](https://github.com/TobuChiri/tex-bilingual-writer/releases/download/v4.0.3/tex-bilingual-writer-4.0.3.vsix)　·　[安装与配置](docs/GUIDE.md)　·　[新版变化](CHANGELOG.md)　·　[独立桌面版](https://github.com/TobuChiri/tex-bilingual-writer-desktop)

## 先改了英文，再改中文，会覆盖吗？

在这段练习里，作者先给英文加上了 `using a fixed seed`，随后把中文从“从图库抽取 40 张图像”改成“去重后，从每个类别中随机抽取 24 张图像”。

**写作室** 分开标出两边的改动，选中需要调整的第一句。第二句只说明图片保存格式，留在选区外。生成前可以扩大或缩小范围，生成后再核对手加的条件和数量。

![真实 VS Code 窗口。左侧是中文注释与已手改的英文，右侧分别标出中文变化、英文手改和待修订的第一句](docs/showcase/scope.png)

[放大查看选句](docs/showcase/scope.png)　·　[打开这段练习](example/trial/sections/methods.tex)　·　[查看保存时差异审阅动图](docs/demo.gif)

## 第一次试用

1. 安装 **VS Code 桌面版 1.96 或更新版本**，下载上方 VSIX。在扩展页的“…”菜单里选择 **从 VSIX 安装**，保存工作后运行 `Developer: Reload Window`。使用旧标识的版本时，请先禁用旧版，避免重复触发。
2. 打开可信的本地 LaTeX 文件夹。用命令面板搜索 **打开写作室**，也可以从 **导入与导出 → 新建双语练习** 创建独立工程。
3. 先试一个本地修改。在英文稿中放入下面一组文字并保存，把注释里的 12 改成 14，点击 **同步本段** 或按 `Ctrl+Alt+Y`。查看英文数字及未变化的第二句。明确的数值替换通常可在本机完成。
4. 需要语义修订时，运行 **配置默认来源与 API**，选择自己可用的模型。进入 **隐私与更新 → 用示例检查模型连接**，可先用固定示例测试。

```tex
% 中文对照
% 我们检查了 12 张图像。每张图像都通过了检查。
We checked 12 images. Each image passed the check.
```

| 写作习惯 | 对应入口 |
| --- | --- |
| 只改一个段落 | 点“同步本段”看差异，或用“重译本段”重新生成整段 |
| 想写完再统一审阅 | 运行“切换手动保存时翻译”。启用后主动按 `Ctrl+S` 汇总修改，定时自动保存不会触发 |
| 希望就在原文上确认 | 单独开启行内建议，按 `Tab` 接受、`Esc` 放弃。[查看实录](docs/inline-demo.gif) |
| 中英文句子数量不一致 | 在“跨句修订”中检查英文选区，必要时拖动调整。无法确定的条件由作者决定 |
| 只有英文初稿 | “生成中文对照注释”支持选择段落，预览后逐项接收 |

保存翻译与行内建议默认关闭。**常规同步的默认上下文是全文**，可能把当前稿件的中英文内容发往所选服务。可改用智能或快速模式。写作室的跨句修订使用目标段及修订依据。涉及未公开稿件时，先核对发送范围。独立中文稿默认保持不动。

## 同一个 91.7%，该更新哪几处？

在内置练习中，Cedar 测试集的准确率从 91.7% 更新到 93.8%。打开 **写作室 → 实验记录**，导入 [模拟 CSV](example/trial/runs.csv)，选择实验、数据集、划分与指标。13 处相同数值中，7 处符合条件，另外 6 处各有不同的实验含义。

![从 CSV 找出 7 个候选点，选中后预览跨文件改动，写入两份 TeX 文件，最后预览撤回](docs/showcase/experiment.gif)

[放大查看候选与来源](docs/showcase/candidates.png)　·　[练习步骤](example/trial/试用说明.txt)　·　[按正文事实检查联动](SCIENCE.md)

每条候选可核对文件、行号和记录来源，也能区分“增加 2.1 个百分点”与“相对提高约 2.29%”。**确认数值联动会直接保存勾选的文件**，请先保存其他编辑。操作前有本机备份，撤回也有独立预览。以上数据均为虚构，动图由实际界面操作步骤组成。

## 从草稿到交稿

- **上下文与历史。** 使用工程术语表，查看中英文修改依据，保存命名快照、批注和待办。切换到桌面端时可在同一 Windows 账户下接续写作室的草稿及配对记录。
- **编译与定位。** 安装 [LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop) 和本机 TeX 工具链。开启 SyncTeX 后，双击正文定位 PDF，反向跳转在 LaTeX Workshop 内配置。工程检查还支持错误定位、引用补全、LuaLaTeX 和 Biber。
- **投稿与交换。** 可导入工程 ZIP，预览双语、英文、中文和投稿副本，核对引用、图片与文件清单。匿名要求仍需手动复核。

## 隐私和反馈

模型可使用 Codex CLI、已授权的 OpenCode Go 或自填兼容接口。密钥请在扩展的专用输入框填写，勿放入工作区设置、稿件、截图或问题描述。若要临时停止请求，在“隐私与更新”中暂停两端的模型调用。

[使用与设置指南](docs/GUIDE.md)　·　[双端写作室](WRITING-STUDIO.md)　·　[SHA-256 校验](https://github.com/TobuChiri/tex-bilingual-writer/releases/download/v4.0.3/SHA256SUMS.txt)　·　[历史版本](https://github.com/TobuChiri/tex-bilingual-writer/releases)　·　[用虚构示例反馈问题](https://github.com/TobuChiri/tex-bilingual-writer/issues)
