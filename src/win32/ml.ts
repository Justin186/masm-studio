/**
 * Win32 ML (MASM 6.15) build channel.
 *
 * The MASM 6.15 toolchain shipped with ML615 is a 32-bit Windows console
 * program: it cannot run inside DOSBox, but it can be invoked directly from the
 * extension host. This module provides assemble / link / run for that toolchain.
 *
 * - `32bit`: `ml /coff /c /Zi` → `link /subsystem:console` → run the .exe
 * - `16bit`: `ml /Zm /c` (OMF object only, no linking)
 */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import * as cp from "child_process";

type Mode = "32bit" | "16bit";

export interface Win32Api {
    /** Compile only; resolves to the produced exe path (or null on failure). */
    build(uri?: vscode.Uri): Promise<string | null>;
    run(uri?: vscode.Uri): Promise<void>;
    debug(uri?: vscode.Uri): Promise<void>;
}

/**
 * Runs a compiled 16-bit executable inside DOSBox.
 * Injected by the host so the extension can reuse its own DOSBox instance
 * (same conf template, same autoexec handling) instead of spawning a raw one.
 */
export type DosboxRunner = (exePath: string, debugMode: boolean) => Promise<void>;

const DIAG_RE = /^(.*?)\((\d+)\)\s*:\s*(fatal error|error|warning)\s*([A-Za-z]\d+)?\s*:\s*(.*)$/i;

function config() {
    return vscode.workspace.getConfiguration("masmtasm");
}

function firstExisting(candidates: string[]): string | null {
    for (const candidate of candidates) {
        if (candidate && fs.existsSync(candidate)) {
            return candidate;
        }
    }
    return null;
}

/**
 * Locate `ml.exe`, in this order:
 * 1. `masmtasm.win32.mlPath`
 * 2. the toolchain bundled with the extension (resources/toolchains/ML615)
 * 3. `ML615/ml.exe` next to the workspace
 * 4. `PATH`
 */
export function resolveMl(context?: vscode.ExtensionContext): string | null {
    const configured = (config().get<string>("win32.mlPath", "") || "").trim();
    if (configured) {
        return fs.existsSync(configured) ? configured : null;
    }
    if (context) {
        const bundled = path.join(
            context.extensionUri.fsPath,
            "resources",
            "toolchains",
            "ML615",
            "ml.exe"
        );
        if (fs.existsSync(bundled)) {
            return bundled;
        }
    }
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const candidates: string[] = [];
    if (folder) {
        candidates.push(
            path.join(folder, "ML615", "ml.exe"),
            path.join(folder, "ML615", "ML.EXE"),
            path.join(folder, "ml.exe")
        );
    }
    for (const dir of (process.env.PATH || "").split(path.delimiter)) {
        if (dir) {
            candidates.push(path.join(dir, "ml.exe"), path.join(dir, "ML.EXE"));
        }
    }
    return firstExisting(candidates);
}

function getMode(): Mode {
    return config().get<Mode>("win32.mode", "32bit") === "16bit" ? "16bit" : "32bit";
}

function activeFile(uri?: vscode.Uri): vscode.Uri | undefined {
    if (uri) {
        return uri;
    }
    const editor = vscode.window.activeTextEditor;
    if (editor && editor.document.languageId === "assembly") {
        return editor.document.uri;
    }
    return editor?.document.uri;
}

function runProcess(
    exe: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    channel: vscode.OutputChannel
): Promise<{ code: number | null; output: string }> {
    return new Promise((resolve, reject) => {
        channel.appendLine(`> ${exe} ${args.join(" ")}`);
        const child = cp.spawn(exe, args, { cwd, env, windowsHide: true });
        let output = "";
        const collect = (data: Buffer) => {
            const text = data.toString();
            output += text;
            channel.append(text);
        };
        child.stdout?.on("data", collect);
        child.stderr?.on("data", collect);
        child.on("error", (err) => reject(err));
        child.on("close", (code) => resolve({ code, output }));
    });
}

function reportDiagnostics(
    output: string,
    collection: vscode.DiagnosticCollection,
    channel: vscode.OutputChannel
): void {
    collection.clear();
    const map = new Map<string, vscode.Diagnostic[]>();
    for (const line of output.split(/\r?\n/)) {
        const match = line.match(DIAG_RE);
        if (!match) {
            continue;
        }
        const [, file, lineNo, kind, code, message] = match;
        const lineIndex = Math.max(0, Number(lineNo) - 1);
        const severity = /^warning/i.test(kind)
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Error;
        const diagnostic = new vscode.Diagnostic(
            new vscode.Range(lineIndex, 0, lineIndex, Number.MAX_SAFE_INTEGER),
            `${code ? code + ": " : ""}${message}`.trim(),
            severity
        );
        diagnostic.source = "MASM (Win32 ML)";
        const key = path.resolve(file);
        const list = map.get(key) ?? [];
        list.push(diagnostic);
        map.set(key, list);
    }
    for (const [file, diagnostics] of map) {
        collection.set(vscode.Uri.file(file), diagnostics);
    }
    if (map.size > 0) {
        channel.appendLine(`found ${[...map.values()].reduce((a, b) => a + b.length, 0)} diagnostic(s)`);
    }
}

export function activateWin32(
    context: vscode.ExtensionContext,
    runInDosbox?: DosboxRunner
): Win32Api {
    const channel = vscode.window.createOutputChannel("MASM Studio (ML 6.15)");
    const collection = vscode.languages.createDiagnosticCollection("masm-studio-ml615");
    context.subscriptions.push(channel, collection);

    async function build(
        uri: vscode.Uri | undefined,
        after: "none" | "run" | "debug"
    ): Promise<string | null> {
        const target = activeFile(uri);
        if (!target) {
            vscode.window.showErrorMessage("没有可编译的 .asm 文件");
            return null;
        }
        const doc = await vscode.workspace.openTextDocument(target);
        if (doc.isDirty) {
            await doc.save();
        }

        const ml = resolveMl(context);
        if (!ml) {
            const pick = await vscode.window.showErrorMessage(
                "找不到 ml.exe：请在设置里填写 masmtasm.win32.mlPath（例如 d:\\Assembly\\ML615\\ml.exe）",
                "打开设置"
            );
            if (pick) {
                vscode.commands.executeCommand("workbench.action.openSettings", "masmtasm.win32.mlPath");
            }
            return null;
        }

        const mode = getMode();
        const parsed = path.parse(target.fsPath);
        const objPath = path.join(parsed.dir, `${parsed.name}.obj`);
        const exePath = path.join(parsed.dir, `${parsed.name}.exe`);
        const env: NodeJS.ProcessEnv = { ...process.env };
        const toolDir = path.dirname(ml);
        env.INCLUDE = [parsed.dir, toolDir, path.join(toolDir, "INCLUDE"), env.INCLUDE]
            .filter(Boolean)
            .join(";");
        env.LIB = [parsed.dir, toolDir, path.join(toolDir, "bin32"), env.LIB]
            .filter(Boolean)
            .join(";");
        // The PATH order decides which linker `ml` picks up:
        // - 16-bit: the LINK 5.60 next to ml.exe (Segmented Executable Linker)
        // - 32-bit: the PE linker in bin32 (also needs mspdb60.dll from there)
        env.PATH =
            mode === "32bit"
                ? [path.join(toolDir, "bin32"), toolDir, env.PATH].filter(Boolean).join(path.delimiter)
                : [toolDir, env.PATH].filter(Boolean).join(path.delimiter);

        channel.clear();
        channel.show(true);

        // One `ml` invocation does everything: it assembles and then runs the
        // linker itself. `/link` forwards the remaining options to LINK.
        const lstPath = path.join(parsed.dir, `${parsed.name}.lst`);
        const args =
            mode === "16bit"
                ? ["/nologo", `/Fo${objPath}`, `/Fl${lstPath}`, target.fsPath]
                : [
                      "/coff",
                      "/Zi",
                      "/nologo",
                      `/Fo${objPath}`,
                      `/Fl${lstPath}`,
                      target.fsPath,
                      "/link",
                      "/subsystem:console",
                      `/out:${exePath}`,
                  ];

        const compiled = await runProcess(ml, args, parsed.dir, env, channel);
        reportDiagnostics(compiled.output, collection, channel);
        if (compiled.code !== 0) {
            vscode.window.showErrorMessage(`编译失败（exit ${compiled.code}）`);
            return null;
        }

        channel.appendLine(`\n已生成：${exePath}`);
        if (after === "none") {
            vscode.window.showInformationMessage(`编译完成：${path.basename(exePath)}`);
            return exePath;
        }

        if (mode === "16bit") {
            // 16-bit DOS executables cannot run on Windows: hand them to DOSBox
            if (runInDosbox) {
                await runInDosbox(exePath, after === "debug");
            } else {
                const dosboxCmd =
                    (config().get<string>("command.dosbox", "dosbox") || "dosbox").trim() || "dosbox";
                channel.appendLine(`\n在 DOSBox 中运行：${dosboxCmd} "${exePath}"`);
                cp.spawn(`${dosboxCmd} "${exePath}"`, {
                    cwd: parsed.dir,
                    shell: true,
                    detached: true,
                    stdio: "ignore",
                }).unref();
            }
            return exePath;
        }

        if (after === "debug") {
            vscode.window.showWarningMessage("32 位程序的调试暂未支持，已生成 exe");
            return exePath;
        }

        await runProcess(exePath, [], parsed.dir, env, channel).catch((err) =>
            vscode.window.showErrorMessage(`运行失败：${err.message}`)
        );
        return exePath;
    }

    return {
        build: (uri?: vscode.Uri) => build(uri, "none"),
        run: async (uri?: vscode.Uri) => {
            await build(uri, "run");
        },
        debug: async (uri?: vscode.Uri) => {
            await build(uri, "debug");
        },
    };
}
