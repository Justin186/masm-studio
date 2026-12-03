# 16 位/32 位 DOS 汇编语言支持

[中文](README.zh.md)|[English](README.md)

:raising_hand:实现对 DOSBox 等汇编工具的快速调用。主要针对 DOS 下的单文件汇编语言学习，可能适合学习《汇编语言》、《微机原理》等课程，主要功能特性如下：

- :bookmark_tabs:（**语法支持**）代码高亮，大纲信息，悬浮提示，代码格式化，错误信息标注功能
- :electric_plug:（**运行调试**）提供编辑器右键菜单选项：在汇编语言编辑器中添加了“打开 DOSBox、运行、调试”三个选项
- :bar_chart: 提供 diagnose**错误信息标注**功能：如果汇编未通过，会根据汇编器输出标明错误信息与位置。可以在命令面板中输入`清除MASM/TASM的所有问题信息`来清除本插件输出的诊断问题信息
- :computer: 支持包括 Web 在内的所有 VSCode 版本和平台，参见[平台支持](#平台支持)。支持在[vscode.dev](https://vscode.dev/github/dosasm/dos-assembly-codes)上在线体验该插件。
- 注：该插件为学习 DOS 下的汇编语言开发，可能并不适合复杂的多文件汇编项目

## 与上游 masm-tasm 的差异

本仓库基于 [masm-tasm v2](https://github.com/dosasm/masm-tasm) 分支，针对“老师发一套工具链、学生写单文件作业”的场景做了如下改造。

### 工具链

- **内置 MASM 5.00 与 MASM 6.15**：`resources/toolchains/MASM5`（`MASM.EXE` / `LINK.EXE` / `DEBUG.EXE`）与 `resources/toolchains/ML615`（`ml.exe`、`LINK.EXE`、`bin32` 导入库），不再解压 js-dos 包，首次运行无需联网。
- **MASM 6.15 走 Windows 原生编译**：`ml.exe` 是 Win32 程序，任何 DOS 模拟器都加载不了。选择 `MASM-v6.15` 时由扩展在 Windows 侧执行 `ml`（默认 16 位 OMF + LINK 5.60），再把产物交给 DOSBox 运行；把 `masmtasm.win32.mode` 设为 `32bit` 则改用 `ml /coff` + PE 链接器。
- **移除 MASM 6.11**：其 `ML.EXE` 是 Win32 PE，在 DOSBox 中必然报 `This program cannot be run in DOS mode`，已从选项中删除。

### 运行环境

- **默认直接挂载工作区**（`ASM.mountMode = direct`）：DOS 里的 `D:\` 就是你的项目目录，和手工启动 DOSBox 完全一致，不再把源码复制到临时目录，产物（`.obj` / `.exe`）留在源文件旁边。
- **默认读取系统 DOSBox 配置**：保留 `[sdl]`、`[cpu]` 等窗口与性能设置，只向 `[autoexec]` 追加命令；DOSBox-X 同样支持，会自动探测 `C:\DOSBox-X\dosbox-x.conf` 与安装路径，可用 `masmtasm.dosboxX.confPath` 指定。
- **调试可用**：内置 `debug.exe` 会挂载为 `Y:` 并加入 `PATH`，避免因项目目录里没有 `debug.exe` 而出现 `Illegal command: debug`。

### 语言支持

- **重写语法高亮**：补全伪指令（`.MODEL` `.CODE` `.DATA` `.STACK` `.386`…）、`INCLUDE` / `EXTERN` / `IF` 系列、标签与数据名、`DB` / `DW` / `OFFSET` / `WORD PTR`、缺失的 `Jcc` / `CMOVcc` / `SETcc` 等；修复 `(?i)` 写在 lookahead 内导致整条规则失效、字符串正则跨行匹配等问题。
- **配色跟随主题**：不再写死颜色，改用标准 TextMate scope（`keyword.control`、`constant.numeric`、`entity.name.function` 等），深色与浅色主题自动适配。
- **悬停中文化**：本地文档补齐 97 条中文说明（共 176/198），命中译文时只显示中文，不再把中文描述和英文 cppdoc/FELIX 拼在一起。

### 命令与设置

- 新增命令 `MASM: 编译当前程序(汇编+链接)`，只编译不运行。
- 命令 ID 由 `masmtasm.*` 改为 `masm-studio.*`。
- `ASM.emulator` 仅保留 `dosbox` 与 `dosbox-x`；js-dos 代码保留但不在界面暴露。
- 新增设置：`masmtasm.win32.mlPath`、`masmtasm.win32.linkPath`、`masmtasm.win32.mode`、`masmtasm.dosboxX.confPath`。

> 说明：`resources/toolchains/` 下的 MASM / ML615 二进制属于微软商业软件，仅供本地教学使用，不在本仓库的 MIT 许可范围内。

## :rocket:DEMO 示例

![jsdos demo](pics/demo_jsdos.gif)

### Demo 1 :flashlight: 代码格式化与错误输出

| 格式化代码                   | 错误信息输出                        |
| ---------------------------- | ----------------------------------- |
| ![](pics/demo_PLFeature.gif) | ![](pics/demo_diagnose_tasm_zh.gif) |

提供一些“编程语言特性”（悬浮提示，代码格式化，跳到定义，查看引用）来方便代码编写与阅读。如果不喜欢，可以在设置中的`masmtasm.language.Hover`、`masmtasm.language.programmaticFeatures`中关闭，重启之后会生效。同时也可以使用其他插件提供的语言功能如[ASM Code Lens](https://marketplace.visualstudio.com/items?itemName=maziac.asm-code-lens) 提供的 language ID `asm-collection`

### Demo 2 :running:: 运行调试代码

| 调用 DOSBox 运行 TASM             | 调用 jsdos 运行 MASM      |
| --------------------------------- | -------------------------------- |
| ![](pics/demo_dosbox_tasm_zh.gif) | ![](pics/demo_jsdos_masm_debug.gif) |

当打开一个`ASM`后缀的汇编文件时，可以在编辑器右击，会出现以下三个选项：

1. 打开 DOS 环境：打开 DOSBox，然后就可以手动在打开的 DOSBox 窗口输入指令进行操作
2. 运行当前程序(汇编+链接+运行)：生成 exe 程序并运行
3. 调试当前程序(汇编+链接+调试)：生成 exe 程序并调试，使用 MASM 则会调用 debug 调试，使用 TASM 会调用 td 调试

#### 运行调试说明

- 默认（`ASM.mountMode = direct`）直接把工作区挂载为 DOS 的 `D:`，`D:\` 就是你打开的项目目录，与手工启动 DOSBox 完全一致；产物 `.obj` / `.exe` 留在源文件旁边。
- 把 `ASM.mountMode` 改成 `copy` 可恢复旧行为：先把文件复制到独立目录再操作，以保持工作区整洁。
- 想改用其它目录作为 DOS 的根目录，可设置 `ASM.mountPath`。

#### 使用 `dosasm.jsonc` 进行项目配置

对于多文件项目或自定义构建流程，你可以在项目目录中放置 `dosasm.jsonc` 文件。当你右键点击 `.asm` 文件运行/调试时，扩展会从文件所在目录向上递归查找 `dosasm.jsonc`。如果找到，则使用其中定义的配置执行，而非默认设置。

**Example 示例** `dosasm.jsonc` (see [dosasm.jsonc v1](https://github.com/dosasm/masm-tasm/tree/v2/dev/dosasm-action/v1.md)):

- [多文件项目](https://github.com/dosasm/masm-tasm/tree/v2/samples/multi)
- [编译为com文件](https://github.com/dosasm/masm-tasm/tree/v2/samples/com-vs-exe)
- [Turbo C 语言项目示例](https://github.com/dosasm/masm-tasm/tree/v2/samples/turboC)

**模板变量：**
- `${file}` — 汇编文件在 DOS 中的完整路径
- `${filename}` — 不含扩展名的文件路径
- `${actionFolder}` — 包含 `dosasm.jsonc` 文件的目录
- `${<built-in>/TASM.jsdos}` — 解压后的 bundle 文件夹路径（扩展会自动解压 `.jsdos` 压缩包，并将解压后的文件夹作为该变量的值，以便挂载为 DOS 驱动器）

**工作原理：**
- `action.before` 命令用于设置 DOS 环境（挂载驱动器、设置 PATH 等）
- `action.run` 命令用于汇编、链接和执行程序
- `action.debug` 命令用于汇编、链接和启动调试器
- `action.open` 命令用于打开模拟器而不运行程序
- 当找到 `dosasm.jsonc` 时，默认的单文件挂载行为会被跳过——`before` 段完全控制环境设置
- **Bundle 解压**：`${<built-in>/TASM.jsdos}` 引用内置的 `.jsdos` 压缩包。扩展会自动解压该压缩包到一个文件夹，并将变量替换为该文件夹路径，以便挂载为 DOS 驱动器

## 平台支持

该扩展通过 [Node.js 的 `child_process` 模块](https://nodejs.org/api/child_process.html) 与 DOSBox(-X) 二进制程序进行交互。
若要使用此功能，你必须预先安装 DOSBox 或 DOSBox-X。

由于 VS Code 主要基于 JavaScript（TypeScript）构建，因此我们支持 DOSBox(-X) 的 WebAssembly（Wasm）版本——即 [js-dos](https://js-dos.com/overview.html)。
本扩展内置了运行 js-dos 所需的全部文件，并将其作为 Web 平台下的默认 DOS 模拟器。


## :cd:插件调用 dosbox 时会挂载哪些目录

| DOSBox | 电脑中的真实目录 |
| ------ | ---------------- |
| C:     | 汇编工具目录     |
| D:     | 插件汇编工作目录 |

### 编译成 COM 文件

### 插件安装路径一般在哪里

VSCode 文档中关于插件安装路径的说明[VSCode-doc](https://code.visualstudio.com/docs/editor/extension-gallery#_where-are-extensions-installed)，摘录如下

- Windows `%USERPROFILE%\.vscode\extensions`
- macOS `~/.vscode/extensions`
- Linux `~/.vscode/extensions`

### :clap:文档 & 感谢 & 许可

- 感谢南邮的《微型计算机原理与接口技术》课程
- 该插件受[Woodykaixa](https://github.com/Woodykaixa)的 [masm-code](https://github.com/Woodykaixa/masm-code)启发
- 插件通过[DOSBox](https://www.dosbox.com)、[caiiiycuk](https://github.com/caiiiycuk)的[JS DOS](https://js-dos.com/) 和[MSDOS player](http://takeda-toshiya.my.coocan.jp/msdos)模拟 DOS 环境
- 插件使用了[Roncho](https://marketplace.visualstudio.com/publishers/Roncho)的[Assembly (TASM)](https://marketplace.visualstudio.com/items?itemName=Roncho.assembly-8086)中的汇编语法信息
- 一些[相关信息](doc/license_and_info.md)和[鸣谢](doc/Thanks.md)
- 一些相关资料：[wiki](https://github.com/dosasm/masm-tasm/wiki)
- 插件难免会有一些 bug，欢迎到 github 发[issue](https://github.com/dosasm/masm-tasm/issues)或者邮件`xsro@foxmail.com`，一起交流和完善。

Enjoy!:smile:
