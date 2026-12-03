# Basic Support for MASM/TASM v2.x
[Chinese](README.zh.md) | [English](README.md)
[中文 in Gitee](https://gitee.com/dosasm/masm-tasm/)

Basic language support for assembly in **DOS** environment.
It may be suitable for studying MASM/TASM in DOSBox
or courses like *Principles and Peripheral Technology of Microprocessor*.

- **Language Support**: Offers *grammar* validation, basic *outline* view, *hover* tips, and *code formatting* support for DOS assembly language
- **Status Bar**: Quick access to switch DOS emulator and assembler independently, with executable paths shown
- **Run and Debug**: Right-click on the VS Code editor panel to run and debug your code
- **Diagnose**: Processes the output of ASM tools and displays diagnostics in VS Code
- Supports all platforms including **Web** support try me in your browser by click [vscode.dev](https://vscode.dev/github/dosasm/dos-assembly-codes).
- Note: This extension is built for learning assembly in DOS, and it does not work with Win32 assembly

## Changes in this fork

This repository is a fork of [masm-tasm v2](https://github.com/dosasm/masm-tasm), tuned for the
"teacher ships one toolchain, students write single-file assignments" workflow.

### Toolchains

- **Bundled MASM 5.00 and MASM 6.15**: `resources/toolchains/MASM5` (`MASM.EXE` / `LINK.EXE` /
  `DEBUG.EXE`) and `resources/toolchains/ML615` (`ml.exe`, `LINK.EXE`, `bin32` import libraries).
  No js-dos bundle is extracted and nothing is downloaded on first run.
- **MASM 6.15 compiles natively on Windows**: `ml.exe` is a Win32 binary and cannot be loaded by
  any DOS emulator. With `MASM-v6.15` selected the extension runs `ml` on the host (16-bit OMF +
  LINK 5.60 by default) and hands the result to DOSBox; set `masmtasm.win32.mode` to `32bit` to
  use `ml /coff` with the PE linker instead.
- **MASM 6.11 removed**: its `ML.EXE` is a Win32 PE and always fails inside DOSBox with
  `This program cannot be run in DOS mode`.

### Runtime

- **Workspace is mounted directly** (`ASM.mountMode = direct`): `D:\` inside DOS is your project
  folder, exactly like launching DOSBox by hand. Sources are no longer copied to a temp directory
  and `.obj` / `.exe` stay next to the `.asm` file.
- **System DOSBox config is used by default**: `[sdl]`, `[cpu]` and other settings are preserved
  and only `[autoexec]` is appended. DOSBox-X is supported too — its conf (`C:\DOSBox-X\`)
  and binary are auto-detected, or set `masmtasm.dosboxX.confPath` explicitly.
- **Debugging works out of the box**: the bundled `debug.exe` is mounted as `Y:` and added to
  `PATH`, so `Illegal command: debug` no longer occurs when the project folder has no debugger.

### Language features

- **Rewritten TextMate grammar**: directives (`.MODEL` `.CODE` `.DATA` `.STACK` `.386`…),
  `INCLUDE` / `EXTERN` / `IF…ENDIF`, labels and data names, `DB` / `DW` / `OFFSET` / `WORD PTR`,
  and previously missing `Jcc` / `CMOVcc` / `SETcc` mnemonics. Also fixed rules that silently
  failed because `(?i)` was placed inside a lookahead, and a cross-line string pattern.
- **Theme-adaptive colours**: no hard-coded colours; standard scopes (`keyword.control`,
  `constant.numeric`, `entity.name.function`, …) let dark and light themes colour the code.
- **Chinese hover documentation**: 97 entries were translated (176 of 198 total); when a
  translation exists only it is shown, instead of appending English cppdoc / FELIX text.

### Commands and settings

- New command `MASM: 编译当前程序(汇编+链接)` — assemble and link without running.
- Command IDs renamed from `masmtasm.*` to `masm-studio.*`.
- `ASM.emulator` only exposes `dosbox` and `dosbox-x` (js-dos code kept, not surfaced).
- New settings: `masmtasm.win32.mlPath`, `masmtasm.win32.linkPath`, `masmtasm.win32.mode`,
  `masmtasm.dosboxX.confPath`.

> Note: the MASM / ML615 binaries under `resources/toolchains/` are Microsoft commercial software,
> provided for local teaching use only and not covered by this repository's MIT license.

## Demo

### Demo 1: Language Features
| Format Code                  | Diagnose                         |
| ---------------------------- | -------------------------------- |
| ![](pics/demo_PLFeature.gif) | ![](pics/demo_diagnose_tasm.gif) |

The extension provides language features such as hover hints, code formatting, and jump to definition for the `assembly` language ID.

#### Code Formatting

The built-in formatter follows the style of sample `.asm` files:
- Labels at column 0, instructions indented with tabs
- Top-level directives (`.386`, `.model`, `.STACK`, `include`, etc.) stay at column 0
- Blank lines preserved as truly empty
- Original operand spacing and comments preserved
- Formatting is idempotent — running it twice produces the same result
- Use the **Format Document** command (`Shift+Alt+F`) to apply formatting.
You can also use other assembly language support extensions (e.g., the `asm-collection` language ID) by installing [ASM Code Lens](https://marketplace.visualstudio.com/items?itemName=maziac.asm-code-lens).

### Demo 2: Run and Debug
| Using TASM via DOSBox          | Using MASM via jsdos   |
| ------------------------------ | ----------------------------- |
| ![](pics/demo_dosbox_tasm.gif) | ![](pics/demo_jsdos_masm_debug.gif) |

When editing `assembly` files, right-click in the editor panel to access the following options:
1. **Open Emulator**: Launch DOSBox and prepare the runtime environment
2. **Run ASM Code**: Assemble, link, and execute the program
3. **Debug ASM Code**: Assemble, link, and debug the program

#### Run/Debug Notes
- By default (`ASM.mountMode = direct`) the workspace is mounted as `D:` inside DOS, so `D:\` is exactly your project folder — same as launching DOSBox by hand, with `.obj` / `.exe` produced next to the source.
- Set `ASM.mountMode` to `copy` to restore the old behaviour of assembling in an isolated directory.
- Use `ASM.mountPath` if you want a different folder to be the DOS root.
- Note that this extension is not optimized for complex projects.

#### Project Configuration with `dosasm.jsonc`

For multi-file projects or custom build workflows, you can place a `dosasm.jsonc` file in your project directory. When you right-click an `.asm` file to run/debug, the extension searches upward from the file's directory for `dosasm.jsonc`. If found, it uses the configuration defined there instead of the default settings.

**Example** `dosasm.jsonc` (see [dosasm.jsonc v1](https://github.com/dosasm/masm-tasm/tree/v2/dev/dosasm-action/v1.md)):

- [multi file project sample](https://github.com/dosasm/masm-tasm/tree/v2/samples/multi)
- [compile to .com file](https://github.com/dosasm/masm-tasm/tree/v2/samples/com-vs-exe)
- [Turbo C example](https://github.com/dosasm/masm-tasm/tree/v2/samples/turboC)

**Template variables:**
- `${file}` — the full path of the assembly file in DOS
- `${filename}` — the file path without extension
- `${actionFolder}` — the directory containing the `dosasm.jsonc` file
- `${<built-in>/TASM.jsdos}` — the extracted bundle folder path (the extension automatically extracts the `.jsdos` zip bundle and mounts the resulting folder)

**How it works:**
- The `action.before` commands set up the DOS environment (mount drives, set PATH, etc.)
- The `action.run` commands assemble, link, and execute the program
- The `action.debug` commands assemble, link, and launch the debugger
- The `action.open` commands are used when opening the emulator without running
- When `dosasm.jsonc` is found, the default single-file mount behavior is skipped — the `before` section fully controls the environment setup

**Copy file before run/debug:**
- `action.copyFileAs` (string | null): Controls whether the active file is copied before run/debug
  - String: file is copied to this path (relative to the action folder)
  - null: file is not copied, the original file path is used directly
- **Bundle extraction**: `${<built-in>/TASM.jsdos}` references a built-in `.jsdos` zip bundle. The extension extracts this bundle to a folder and replaces the variable with the folder path, so you can mount it as a DOS drive

## Platform Support
This extension interfaces with the DOSBox(-X) binary via [Node.js's `child_process` module](https://nodejs.org/api/child_process.html).
You must install DOSBox or DOSBox-X first to use this feature.

Since VS Code is primarily built with JavaScript (TypeScript), we support the WebAssembly (Wasm) version of DOSBox(-X) — namely [js-dos](https://js-dos.com/overview.html).
The extension bundles all required js-dos files, and it uses js-dos as the default DOS emulator for Web platform support.

## Docs & Acknowledgments & Licenses
- Special thanks to my teacher, *Mr. Han*. Wishing 2020 and the coming 2021 to be happy and fulfilling years.
- Inspired by [Woodykaixa](https://github.com/Woodykaixa)'s [masm-code](https://github.com/Woodykaixa/masm-code) project
- Thanks to the excellent DOS emulators: [DOSBox-x](https://dosbox-x.com/), [DOSBox](https://www.dosbox.com), [caiiiycuk](https://github.com/caiiiycuk)'s [js-dos](https://js-dos.com/), and [msdos-player](http://takeda-toshiya.my.coocan.jp/msdos)
- Thanks to [Roncho](https://marketplace.visualstudio.com/publishers/Roncho)'s extension [Assembly (TASM)](https://marketplace.visualstudio.com/items?itemName=Roncho.assembly-8086) and [blindtiger](https://github.com/9176324)'s [masm](https://github.com/9176324/bltg-team.masm) for reference on assembly language support
- We welcome [issues](https://github.com/dosasm/masm-tasm/issues) and pull requests to help improve this extension
- [Acknowledgments](dev/doc/Thanks.md)
- [Additional Information: Wiki](https://github.com/dosasm/masm-tasm/wiki)

Enjoy! 😊