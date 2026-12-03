/**
 * main-node.ts — Desktop entry point (supports DOSBox + jsdos)
 *
 * This file is the Node.js environment extension entry point, supporting all four emulators:
 * - dosbox / dosbox-x: invokes local DOSBox via child process
 * - jsdos / jsdos-x: runs in browser via WebAssembly
 *
 * The jsdos path reuses logic from run.ts; the DOSBox path is implemented in this file.
 */

import * as vscode from "vscode";
import * as path from "path";
import * as nodefs from "fs";
import * as cp from "child_process";
import { Utils } from "vscode-uri";

import { ActionType, DosEmulatorType, ActionProfile } from "./types";
import * as config from "./config";
import { getStorageBasePath } from "./config";
import { emptyFolder, uriUtils } from "../utils/util";
import { logger } from "../utils/logger";
import * as statusBar from "./statusBar";
import * as Diag from "../diagnose/main";
import {
    activateDosbox,
    DOSBox,
    getDosboxXConfPath,
    isBuiltinConf,
    resolveConfTemplatePath,
} from "./dosbox/main";
import { activateWin32, resolveMl } from "../win32/ml";
import { activateJSdos } from "./jsdos/main";
import { CIManager } from "./jsdos";
import { runJsdos, resolveFile, resolveBundleData, logAction, loadDosasmConfig, type DosasmConfig } from "./run";
import { DosasmAction, expandCommand, expandCommands, ExpandVars, findBundleRefs, getBundleUri, resolveBundleSource, resolveOverwrite } from "./dosasm-config";

// ─── Logfile Archiving ─────────────────────────────────────────────

/**
 * Move all existing .log files from the assembly tools folder to a `logs` subfolder.
 * This prevents log files from accumulating in the main folder.
 */
function archiveLogFiles(folder: string): void {
    const logsDir = path.join(folder, "logs");
    if (!nodefs.existsSync(logsDir)) {
        nodefs.mkdirSync(logsDir, { recursive: true });
    }

    try {
        const entries = nodefs.readdirSync(folder);
        for (const entry of entries) {
            if (entry.endsWith(".log") || entry.endsWith(".LOG")) {
                const srcPath = path.join(folder, entry);
                const destPath = path.join(logsDir, entry);
                // Only move if the file exists and is a regular file
                if (nodefs.existsSync(srcPath) && nodefs.lstatSync(srcPath).isFile()) {
                    nodefs.renameSync(srcPath, destPath);
                }
            }
        }
    } catch (e) {
        console.error("archiveLogFiles error:", e);
    }
}

// ─── DOSBox Execution Context ────────────────────────────────────

interface DosboxContext {
    actionType: ActionType;
    fileUri: vscode.Uri;
    doc: vscode.TextDocument;
    fileCopyUri: vscode.Uri | null;
    logFileName: string;
    assemblyToolsFolder: vscode.Uri;
    seperateSpaceFolder: vscode.Uri;
    config: DosasmConfig | null;
    resolvedAction: DosasmAction | null;
    bundleFolderMap: Map<string, string>;
    logMountFolder: string | null;
    /** True when D: is the real on-disk directory instead of an isolated copy. */
    directMount: boolean;
}

/** Case-insensitive containment check, matching Windows path semantics. */
function isPathInside(parent: string, child: string): boolean {
    const p = path.resolve(parent).toLowerCase();
    const c = path.resolve(child).toLowerCase();
    return c === p || c.startsWith(p.endsWith(path.sep) ? p : p + path.sep);
}

/**
 * Force the workspace mount and the drive switch onto `drive`.
 * Only commands referencing `${seperateSpaceFolder}` (or a bare drive switch /
 * `cd x:\`) are rewritten, so the assembler bundle mounted on C: stays intact.
 */
function applyMountDrive(cmd: string, drive: string): string {
    const d = drive.toLowerCase();
    const mount = cmd.match(/^(\s*mount\s+)([a-zA-Z])(\s+)(.+)$/i);
    if (mount && mount[4].includes("${seperateSpaceFolder}")) {
        return `${mount[1]}${d}${mount[3]}${mount[4]}`;
    }
    const driveOnly = cmd.match(/^(\s*)([a-zA-Z]):(\s*)$/);
    if (driveOnly) {
        return `${driveOnly[1]}${d}:${driveOnly[3]}`;
    }
    const cd = cmd.match(/^(\s*cd\s+)([a-zA-Z])(:.*)$/i);
    if (cd) {
        return `${cd[1]}${d}${cd[3]}`;
    }
    return cmd;
}

/**
 * Directory that becomes D: when mounting the real workspace.
 * Prefer the workspace folder so sub-directories stay reachable, and fall back
 * to the directory containing the file when it is outside any workspace.
 */
function resolveMountFolder(fileUri: vscode.Uri): vscode.Uri {
    const folder = vscode.workspace.getWorkspaceFolder(fileUri);
    if (folder && fileUri.fsPath.startsWith(folder.uri.fsPath)) {
        return folder.uri;
    }
    return vscode.Uri.file(path.dirname(fileUri.fsPath));
}

/**
 * Build a DOSBox Execution Context.
 *
 * `copyFileAs` copies the active file to a path under DOS. The program parses mount
 * commands from `before` to determine the final DOS location. Different emulators may
 * behave differently at the underlying level, but the effect under DOS is similar.
 */
async function makeDosboxContext(
    actionType: ActionType,
    uri: vscode.Uri,
    context: vscode.ExtensionContext,
    cfg: DosasmConfig | null
): Promise<DosboxContext> {
    const resolved = await resolveFile(uri);
    if (!resolved) throw new Error("no file found");

    const storageBase = getStorageBasePath(context);
    const timeStamp = Date.now().toString();
    // `direct`: mount the real directory so that the DOS environment matches a
    // manually launched DOSBox; `copy`: historical isolated workspace.
    // A dosasm.jsonc always wins because it controls every mount command itself.
    const directMount = !cfg && config.getMountMode() === "direct";
    const customMountPath = config.getMountPath();
    const useCustomMount =
        customMountPath.length > 0 && isPathInside(customMountPath, resolved.uri.fsPath);
    if (directMount && customMountPath.length > 0 && !useCustomMount) {
        logger.channel(
            `ASM.mountPath (${customMountPath}) does not contain the active file, falling back to the workspace root\n`
        );
    }
    const seperateSpaceFolder = directMount
        ? useCustomMount
            ? vscode.Uri.file(customMountPath)
            : resolveMountFolder(resolved.uri)
        : uriUtils.joinPath(storageBase, "workspace");

    const resolvedAction = cfg ? resolveOverwrite(cfg.action, config.getEmulator()) : null;
    const copyFileAs = resolvedAction?.copyFileAs ?? undefined;
    // `copyFileAs` copies the active file to a path under DOS.
    // The program parses mount commands from `before` to determine the final DOS location.
    // Different emulators may behave differently at the underlying level, but the effect under DOS is similar.
    // - `null`: Do not copy; rely on mount commands to make the original file accessible
    // - string: Copy to this path relative to ${seperateSpaceFolder}; DOS path is determined by mount d command
    // - `undefined`: Copy with default filename (TEST.<EXT> for DOSBox)
    const fileCopyUri = directMount
        ? null
        : copyFileAs === null
            ? null
            : copyFileAs
                ? uriUtils.joinPath(seperateSpaceFolder, copyFileAs)
                : uriUtils.joinPath(seperateSpaceFolder, ("test" + uriUtils.extname(resolved.uri)).toUpperCase());

    return {
        actionType,
        fileUri: resolved.uri,
        doc: resolved.doc,
        // MASM 5.00 mounts the bundled toolchain folder itself (mounted as C:),
        // so its logs / archived files live there instead of a bundle folder.
        assemblyToolsFolder:
            config.getAssembler() === "MASM-v5.00"
                ? vscode.Uri.file(
                      path.join(context.extensionUri.fsPath, "resources", "toolchains", "MASM5")
                  )
                : uriUtils.joinPath(storageBase, "bundles", config.getAssembler()),
        logFileName: timeStamp.substring(timeStamp.length - 5) + ".log".toUpperCase(),
        fileCopyUri,
        seperateSpaceFolder,
        config: cfg,
        resolvedAction,
        bundleFolderMap: new Map(),
        logMountFolder: null,
        directMount,
    };
}

// ─── DOSBox Bundle Extraction ──────────────────────────────────

/** Sanitize a bundle name for safe use as a directory path component. */
function sanitizeBundleName(name: string): string {
    // Remove .jsdos extension
    let safe = name.replace(/\.jsdos$/, "");
    // Strip protocol for network URLs
    safe = safe.replace(/^https?:\/\//, "");
    // Replace characters illegal in Windows paths
    safe = safe.replace(/[\/:*?"<>|]/g, "_");
    return safe;
}

/** Extract bundles referenced in jsonc to disk, returning a map of bundle name → extraction path */
async function extractConfigBundles(
    action: DosasmAction,
    context: vscode.ExtensionContext,
    box: DOSBox
): Promise<Map<string, string>> {
    const bundleMap = new Map<string, string>();
    // Scan all command sections (before/run/debug/open) for bundle references
    const allCommands = [
        ...action.before ?? [],
        ...action.run,
        ...action.debug,
        ...(action.open ?? []),
    ];
    for (const bundleName of findBundleRefs(allCommands)) {
        const safeName = sanitizeBundleName(bundleName);
        const extractFolder = vscode.Uri.joinPath(getStorageBasePath(context), "bundles", safeName);
        const data = await resolveBundleSource(context.extensionUri, bundleName);
        await box.fromBundle(data, extractFolder, false);
        logger.channel(`Extracted bundle ${bundleName} to ${extractFolder.fsPath}`);
        bundleMap.set(bundleName, extractFolder.fsPath);
    }
    return bundleMap;
}

// ─── DOSBox Autoexec Construction ────────────────────────────────

/** Get the list of commands to execute */
function getCommands(actionType: ActionType, resolvedAction: DosasmAction | null): string[] {
    if (resolvedAction) {
        return actionType === ActionType.run ? resolvedAction.run
            : actionType === ActionType.debug ? resolvedAction.debug
                : resolvedAction.open ?? [];
    }
    const action = config.resolveOverwrite(config.getAction());
    return actionType === ActionType.run ? action.run
        : actionType === ActionType.debug ? action.debug
            : action.open ?? [];
}

/**
 * Build the DOSBox autoexec command array.
 *
 * The program parses mount commands from `before` to determine the final DOS location
 * of the copied file. Different emulators may behave differently at the underlying level,
 * but the effect under DOS is similar.
 */
function buildDosboxAutoexec(
    actionType: ActionType,
    cfg: DosasmConfig | null,
    ctx: DosboxContext,
    context: vscode.ExtensionContext,
    insertPause?: boolean,
    compileOnly?: boolean
): string[] {
    const autoexec: string[] = [];

    if (cfg) {
        // jsonc mode: dosasm.jsonc controls all mount points (no default auto-mount)
        const fileUri = ctx.fileCopyUri ?? ctx.fileUri;
        const fileParsed = path.parse(fileUri.fsPath);
        const fileOSParsed = path.parse(ctx.fileUri.fsPath);
        const vars: ExpandVars = {
            file: fileUri.fsPath,
            filename: fileUri.fsPath.replace(fileParsed.ext, ""),
            filefolder: fileParsed.dir ? fileParsed.dir + "\\" : fileUri.fsPath.substring(0, 2),
            fileDisk: fileUri.fsPath.substring(0, 1),
            fileOS: ctx.fileUri.fsPath,
            fileOSname: ctx.fileUri.fsPath.replace(fileOSParsed.ext, ""),
            fileOSfolder: fileOSParsed.dir ? fileOSParsed.dir + "\\" : "",
            actionFolder: cfg.actionFolder.fsPath,
            bundlePath: "", // Replaced by bundleFolderMap
            seperateSpaceFolder: ctx.seperateSpaceFolder.fsPath,
            logfile: "C:\\" + ctx.logFileName,
        };

        function expandDosboxCmd(cmd: string): string {
            // First expand variables and built-in bundles
            let r = expandCommand(cmd, vars);
            r = r.replace(/\$\{<built-in>\/([^}]+)\}/g, (_m, name: string) => {
                const p = ctx.bundleFolderMap.get(name);
                return p ? `"${p}"` : `"${getBundleUri(context.extensionUri, name).fsPath}"`;
            });
            // Replace network URLs with local extraction paths
            r = r.replace(/\$\{(https?:\/\/[^}]+)\}/g, (_m, url: string) => {
                const p = ctx.bundleFolderMap.get(url);
                return p ? `"${p}"` : `"${url}"`;
            });

            // Parse mount commands to determine the final DOS location of the copied file.
            // The program automatically parses mount instructions from `before` to make the file
            // appear at the corresponding DOS location. Different emulators may behave differently
            // at the underlying level, but the effect under DOS is similar.
            const mountMatch = r.match(/^\s*mount\s+([a-zA-Z])\s+(.+)/i);
            if (mountMatch) {
                const disk = mountMatch[1].toLowerCase();
                let mountPath = mountMatch[2].trim();
                // Remove surrounding quotes if present
                if ((mountPath.startsWith('"') && mountPath.endsWith('"')) ||
                    (mountPath.startsWith("'") && mountPath.endsWith("'"))) {
                    mountPath = mountPath.slice(1, -1);
                }

                // Track mount folder for logfile placement
                if (ctx.logMountFolder === null) {
                    ctx.logMountFolder = mountPath; // first mount
                }
                if (disk === "c") {
                    ctx.logMountFolder = mountPath; // C: overrides
                }

                // Check if the file is within this mount path and update DOS path accordingly
                if (fileUri.fsPath.startsWith(mountPath)) {
                    const relativePath = path.relative(mountPath, fileUri.fsPath);
                    vars.file = disk + ":\\" + relativePath;
                    vars.filename = vars.file.replace(path.parse(vars.file).ext, "");
                }
            }

            return r;
        }

        autoexec.push(...(ctx.resolvedAction?.before ?? []).map(expandDosboxCmd));

        // `compile only`: drop the trailing "run the program" command
        const commands = [...getCommands(actionType, ctx.resolvedAction)];
        if (compileOnly && commands.length > 0) {
            commands.pop();
        }
        for (const cmd of commands) {
            let r = expandDosboxCmd(cmd);
            autoexec.push(r);
        }
    } else {
        // Default single-file mode: mount commands must be explicitly defined in `before`
        const action = config.resolveOverwrite(config.getAction());
        const fileUri = ctx.fileCopyUri ?? ctx.fileUri;
        // `direct` mount honours ASM.mountDrive; an isolated copy always lives on D:
        const drive = ctx.directMount ? config.getMountDrive().toUpperCase() : "D";
        const rel = path.relative(ctx.seperateSpaceFolder.fsPath, fileUri.fsPath);
        const fileInDosbox = path.win32.resolve(drive + ":\\", rel);
        const fileOSParsed = path.parse(ctx.fileUri.fsPath);
        const vars: ExpandVars = {
            file: fileInDosbox,
            filename: fileInDosbox.replace(path.parse(fileInDosbox).ext, ""),
            filefolder: path.parse(fileInDosbox).dir ? path.parse(fileInDosbox).dir + "\\" : drive + ":\\",
            fileDisk: drive,
            fileOS: ctx.fileUri.fsPath,
            fileOSname: ctx.fileUri.fsPath.replace(fileOSParsed.ext, ""),
            fileOSfolder: fileOSParsed.dir ? fileOSParsed.dir + "\\" : "",
            actionFolder: "",
            bundlePath: ctx.assemblyToolsFolder.fsPath,
            seperateSpaceFolder: ctx.seperateSpaceFolder.fsPath,
            logfile: "C:\\" + ctx.logFileName,
        };

        // Bundled 16-bit toolchain, used as a fallback when the mounted
        // directory has no masm.exe / link.exe of its own.
        const toolchainDir = path.join(
            context.extensionUri.fsPath,
            "resources",
            "toolchains",
            "MASM5"
        );
        if (action.before) {
            for (const cmd of action.before) {
                const withDrive = ctx.directMount ? applyMountDrive(cmd, drive) : cmd;
                const withToolchain = withDrive.replace(/\$\{toolchain\}/g, toolchainDir);
                let r = expandCommand(withToolchain, vars);
                // Track mount folder for logfile placement
                const mountMatch = r.match(/^\s*mount\s+([a-zA-Z])\s+(.+)/i);
                if (mountMatch) {
                    const disk = mountMatch[1].toLowerCase();
                    let mountPath = mountMatch[2].trim();
                    if ((mountPath.startsWith('"') && mountPath.endsWith('"')) ||
                        (mountPath.startsWith("'") && mountPath.endsWith("'"))) {
                        mountPath = mountPath.slice(1, -1);
                    }
                    if (ctx.logMountFolder === null) {
                        ctx.logMountFolder = mountPath;
                    }
                    if (disk === "c") {
                        ctx.logMountFolder = mountPath;
                    }
                }
                autoexec.push(r);
            }
        }

        // `compile only`: drop the trailing "run the program" command
        const commands = [...getCommands(actionType, null)];
        if (compileOnly && commands.length > 0) {
            commands.pop();
        }
        for (const cmd of commands) {
            let r = expandCommand(cmd, vars);
            autoexec.push(r);
        }
    }

    // DOSBox exit behavior
    if (actionType !== ActionType.open && insertPause) {
        switch (config.getDosboxRun()) {
            case "exit":
                autoexec.push("exit");
                break;
            case "pause":
                autoexec.push("pause", "exit");
                break;
            case "choose":
                autoexec.push("@choice Do you need to keep the DOSBox", "@IF ERRORLEVEL 2 exit", "@IF ERRORLEVEL 1 echo on");
                break;
        }
    }

    return autoexec;
}

// ─── DOSBox Configuration Update ─────────────────────────────────────

/**
 * Reload the conf template before every run.
 * DOSBox (0.74) honours `masmtasm.dosbox.confPath`; DOSBox-X keeps its own
 * built-in template for now.
 */
async function resetConfTemplate(
    context: vscode.ExtensionContext,
    box: DOSBox,
    emulator: DosEmulatorType
): Promise<void> {
    if (emulator === DosEmulatorType.dosbox) {
        // Re-read the file so edits to the user's conf apply immediately
        await box.setConf(resolveConfTemplatePath(context));
    } else {
        // DOSBox-X: reload the conf chosen at activation (user file or the
        // generated localized template) so edits apply and autoexec never piles up
        const confUri = getDosboxXConfPath();
        if (confUri) {
            await box.setConf(confUri);
        } else {
            box.resetConf();
        }
    }
}

/** Apply the generated commands according to `masmtasm.dosbox.confAutoexec`. */
function applyAutoexec(box: DOSBox, autoexec: string[]): void {
    if (config.getDosboxConfAutoexecMode() === "append") {
        box.appendAutoexec(autoexec);
    } else {
        box.updateAutoexec(autoexec);
    }
}

/**
 * Whether the user explicitly set `masmtasm.dosbox.config` / `dosboxX.config`.
 * When a custom conf file is in use and nothing was set explicitly, the
 * built-in defaults (e.g. `sdl.windowresolution`) must not overwrite the user's
 * own `[sdl]` settings.
 */
function hasExplicitConfOverrides(emulator: DosEmulatorType): boolean {
    const key = emulator === DosEmulatorType.dosboxX ? "dosboxX.config" : "dosbox.config";
    const inspected = vscode.workspace.getConfiguration("masmtasm").inspect(key);
    if (!inspected) return false;
    return Boolean(
        inspected.globalValue || inspected.workspaceValue || inspected.workspaceFolderValue
    );
}

function updateDosboxConf(
    box: DOSBox,
    emulator: DosEmulatorType,
    context: vscode.ExtensionContext
): void {
    if (
        emulator === DosEmulatorType.dosbox &&
        !isBuiltinConf(context) &&
        !hasExplicitConfOverrides(emulator)
    ) {
        return;
    }
    const dosboxConf = config.getDosboxConfig(emulator);
    if (dosboxConf) {
        for (const id in dosboxConf) {
            const [section, key] = id.toLowerCase().split(".");
            box.updateConf(section, key, dosboxConf[id]);
        }
    }
}

// ─── DOSBox Execution ─────────────────────────────────────────

/**
 * Execute an assembly program in DOSBox.
 *
 * Flow:
 * 1. Copy files to an isolated directory
 *    - `copyFileAs` specifies the filename; the DOS path is determined by parsing mount commands from `before`
 *    - Different emulators may behave differently at the underlying level, but the effect under DOS is similar
 * 2. Extract bundles (if referenced in jsonc)
 * 3. Build autoexec commands (parsing mount commands to determine the final DOS location)
 * 4. Start the DOSBox child process and monitor the log file
 */
async function runDosbox(
    context: vscode.ExtensionContext,
    ctx: DosboxContext,
    box: DOSBox,
    compileOnly = false
): Promise<{ message: string; result: string }> {
    logAction(ctx.actionType, ctx.fileUri.fsPath);

    // Archive previous log files to logs/ subfolder
    archiveLogFiles(ctx.assemblyToolsFolder.fsPath);

    // `direct` mount: never clear or copy into the real workspace
    if (!ctx.directMount) {
        // Prepare the isolated directory
        await emptyFolder(ctx.seperateSpaceFolder);
        if (ctx.fileCopyUri) {
            await vscode.workspace.fs.copy(ctx.fileUri, ctx.fileCopyUri);
        }
    }

    // Extract bundles (jsonc mode)
    if (ctx.config && ctx.bundleFolderMap.size === 0) {
        ctx.bundleFolderMap = await extractConfigBundles(ctx.resolvedAction!, context, box);
    }

    // Extract default bundle (single-file mode). Actions without a
    // `${<built-in>/...}` reference (e.g. MASM-v5.00 uses the bundled toolchain
    // folder directly) have nothing to extract.
    if (!ctx.config) {
        try {
            const bundleData = await resolveBundleData(context, null);
            await box.fromBundle(bundleData, ctx.assemblyToolsFolder, false);
        } catch (e) {
            logger.channel(`no bundle to extract: ${(e as Error).message}\n`);
        }
    }

    // Kill any previous DOSBox process before starting
    box.kill();
    // Small delay to ensure previous process has exited
    await new Promise(r => setTimeout(r, 100));

    // Reload the configuration template on every run: user edits to the config
    // file take effect immediately, and repeated runs never accumulate autoexec
    // lines (append mode would otherwise grow the file each time).
    await resetConfTemplate(context, box, config.getEmulator());

    // Build and set autoexec
    const autoexec = buildDosboxAutoexec(ctx.actionType, ctx.config, ctx, context, true, compileOnly);
    updateDosboxConf(box, config.getEmulator(), context);
    applyAutoexec(box, autoexec);

    // Determine logfile folder from mount commands
    if (ctx.logMountFolder === null) {
        vscode.window.showErrorMessage("No mount command found in dosasm.jsonc. Cannot determine logfile location.");
        throw new Error("No mount command found in dosasm.jsonc. Cannot determine logfile location.");
    }
    const logUri = Utils.joinPath(vscode.Uri.file(ctx.logMountFolder), ctx.logFileName);
    const [hook, promise] = Diag.messageCollector();
    let useNodefsWatch = true;

    if (ctx.actionType !== ActionType.open) {
        // Check if the autoexec contains an exit command
        if (autoexec.includes("exit")) useNodefsWatch = false;
    }

    await box.run().catch(e => {
        console.error(e);
        throw new Error(e);
    });

    // seems useless, almost never fired.
    // if (ctx.actionType !== ActionType.open && useNodefsWatch) {
    //     nodefs.watchFile(logUri.fsPath, () => {
    //         try {
    //             if (nodefs.existsSync(logUri.fsPath)) {
    //                 hook(nodefs.readFileSync(logUri.fsPath, { encoding: "utf-8" }));
    //             }
    //         } catch (e) { console.error(e); }
    //     });
    // }

    const waitResultPromise = new Promise<string>((resolve, reject) => {
        let checkCount = 0;
        const id = setInterval(() => {
            if (nodefs.existsSync(logUri.fsPath)) {
                clearInterval(id);
                const result = nodefs.readFileSync(logUri.fsPath, { encoding: "utf-8" });
                resolve(result);
            }
            if (checkCount > 10) {
                reject();
            }
            checkCount++;
        }, 1000);
    });

    let result: string | undefined = await waitResultPromise.catch(e => { return undefined; });
    if (result) {
        hook(result+"\nD:\\>");
    }

    // Add timeout for the diagnose promise to prevent hanging
    const message = await Promise.race([
        promise,
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Diagnose timeout')), 15000))
    ]).catch(e => { throw new Error("can't get dosbox's result: " + e.message); });
    if (!result) throw new Error("can't get dosbox's result (no log file)");
    return { message, result };
}


/**
 * Execute an assembly program in DOSBox-X.
 *
 * Flow:
 * 1. Copy files to an isolated directory
 *    - `copyFileAs` specifies the filename; the DOS path is determined by parsing mount commands from `before`
 *    - Different emulators may behave differently at the underlying level, but the effect under DOS is similar
 * 2. Extract bundles (if referenced in jsonc)
 * 3. Build autoexec commands (parsing mount commands to determine the final DOS location)
 * 4. Start the DOSBox-X child process and monitor stderr for log output
 */
async function runDosboxX(
    context: vscode.ExtensionContext,
    ctx: DosboxContext,
    box: DOSBox,
    compileOnly = false
): Promise<{ message: string; result: string }> {
    logAction(ctx.actionType, ctx.fileUri.fsPath);

    // Archive previous log files to logs/ subfolder
    archiveLogFiles(ctx.assemblyToolsFolder.fsPath);

    // `direct` mount: never clear or copy into the real workspace
    if (!ctx.directMount) {
        // Prepare the isolated directory
        await emptyFolder(ctx.seperateSpaceFolder);
        if (ctx.fileCopyUri) {
            await vscode.workspace.fs.copy(ctx.fileUri, ctx.fileCopyUri);
        }
    }

    // Extract bundles (jsonc mode)
    if (ctx.config && ctx.bundleFolderMap.size === 0) {
        ctx.bundleFolderMap = await extractConfigBundles(ctx.resolvedAction!, context, box);
    }

    // Extract default bundle (single-file mode). Actions without a
    // `${<built-in>/...}` reference (e.g. MASM-v5.00 uses the bundled toolchain
    // folder directly) have nothing to extract.
    if (!ctx.config) {
        try {
            const bundleData = await resolveBundleData(context, null);
            await box.fromBundle(bundleData, ctx.assemblyToolsFolder, false);
        } catch (e) {
            logger.channel(`no bundle to extract: ${(e as Error).message}\n`);
        }
    }

    // Kill any previous DOSBox process before starting
    box.kill();
    // Small delay to ensure previous process has exited
    await new Promise(r => setTimeout(r, 100));

    // Reload the configuration template on every run: user edits to the config
    // file take effect immediately, and repeated runs never accumulate autoexec
    // lines (append mode would otherwise grow the file each time).
    await resetConfTemplate(context, box, config.getEmulator());

    // Build and set autoexec
    const autoexec = buildDosboxAutoexec(ctx.actionType, ctx.config, ctx, context, true, compileOnly);
    updateDosboxConf(box, config.getEmulator(), context);
    applyAutoexec(box, autoexec);

    // Determine logfile folder from mount commands
    if (ctx.logMountFolder === null) {
        vscode.window.showErrorMessage("No mount command found in dosasm.jsonc. Cannot determine logfile location.");
        throw new Error("No mount command found in dosasm.jsonc. Cannot determine logfile location.");
    }
    const logUri = Utils.joinPath(vscode.Uri.file(ctx.logMountFolder), ctx.logFileName);
    const [lineHook, diagPromise] = Diag.messageCollector();
    let useNodefsWatch = true;

    if (ctx.actionType !== ActionType.open) {
        // Check if the autoexec contains an exit command
        if (autoexec.includes("exit")) useNodefsWatch = false;
    }

    let result: string = "";
    const cpHandler = (p: cp.ChildProcess) => {
        // Listen stderr streams

        p.stderr?.on('data', (data) => {
            const loglines = data.toString().split("\n");
            console.log(data);
            for (const line of loglines) {
                if (line.trim().startsWith("LOG: DOS CON: ")) {
                    const trimed = line.replace("LOG: DOS CON: ", "") + "\n";
                    lineHook(trimed);
                    result += trimed;
                }
            }
        });

        p.on('close', (code) => {
            console.log(`child process exited with code ${code}`);
        });
    };

    // This promise is for the dosbox process itself, not the log collection.
    // It is not awaited here, but it is important to handle errors from the dosbox process.
    const _dosboxRunPromise = box.run(["-log-con"], cpHandler).catch(e => { throw new Error(e); });

    const message = await Promise.race([
        diagPromise,
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('Diagnose timeout')), 15000))
    ]).catch(e => { throw new Error("can't get dosbox's result: " + e.message); });
    if (!result) throw new Error("can't get dosbox's result (no log file)");
    return { message, result };
}



// ─── ML 6.15 (Windows) → DOSBox bridge ──────────────────────────

/**
 * Mount `dir` on the configured drive and run `commands` in DOSBox.
 * Reuses the same conf template / autoexec policy as the normal DOSBox flow,
 * so the window looks exactly like a manual launch.
 */
async function startDosbox(
    box: DOSBox,
    context: vscode.ExtensionContext,
    dir: string,
    commands: string[],
    insertPause = false
): Promise<void> {
    const emulator = config.getEmulator();
    const drive = config.getMountDrive();
    if (emulator === DosEmulatorType.dosbox) {
        await box.setConf(resolveConfTemplatePath(context));
    } else {
        box.resetConf();
    }
    updateDosboxConf(box, emulator, context);
    const autoexec = [`mount ${drive} "${dir}"`];
    // `debug` (and the rest of the 16-bit tools) live in the bundled toolchain,
    // not in the user's project folder, so mount it as Y: and add it to PATH.
    const mlPath = resolveMl(context);
    if (mlPath) {
        autoexec.push(`mount y "${path.dirname(mlPath)}"`);
        autoexec.push("PATH %PATH%;Y:\\");
    }
    const runCommands = commands.filter((c) => c.length > 0);
    autoexec.push(`${drive}:`, ...runCommands);
    if (insertPause && runCommands.length > 0) {
        switch (config.getDosboxRun()) {
            case "exit":
                autoexec.push("exit");
                break;
            case "pause":
                autoexec.push("pause", "exit");
                break;
            case "choose":
                autoexec.push(
                    "@choice Do you need to keep the DOSBox",
                    "@IF ERRORLEVEL 2 exit",
                    "@IF ERRORLEVEL 1 echo on"
                );
                break;
            // "keep": leave the window on the DOS prompt
        }
    }
    if (config.getDosboxConfAutoexecMode() === "append") {
        box.appendAutoexec(autoexec);
    } else {
        box.updateAutoexec(autoexec);
    }
    box.kill();
    await new Promise((r) => setTimeout(r, 100));
    // Not awaited: the DOSBox window has to stay open for the user
    box.run().catch((e) => logger.error(String(e)));
}

/** Run a freshly compiled 16-bit executable in DOSBox. */
async function runExeInDosbox(
    box: DOSBox,
    context: vscode.ExtensionContext,
    exePath: string,
    debugMode: boolean
): Promise<void> {
    const exeDir = path.dirname(exePath);
    const name = path.basename(exePath).toUpperCase();
    // Mount the same root the normal DOSBox flow uses (ASM.mountPath → workspace
    // root → file directory), then cd into the program's folder. This keeps D:
    // identical whether you run MASM-v5.00 or MASM-v6.15.
    const customMount = config.getMountPath();
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(exePath))?.uri.fsPath;
    const mountRoot =
        customMount && isPathInside(customMount, exePath)
            ? customMount
            : folder && isPathInside(folder, exePath)
              ? folder
              : exeDir;
    let rel = path.relative(mountRoot, exeDir);
    // DOS `cd` does not understand quotes, so use a full path to the program
    // instead of changing directory.
    let root = mountRoot;
    if (rel.includes(" ")) {
        // spacess can't be expressed on a DOS command line: mount the program
        // folder directly so the exe name alone is enough
        root = exeDir;
        rel = "";
    }
    const dosDir = rel.length > 0 ? `${config.getMountDrive().toUpperCase()}:\\${rel}` : `${config.getMountDrive().toUpperCase()}:`;
    const target = `${dosDir}\\${name}`;
    await startDosbox(box, context, root, [debugMode ? `debug ${target}` : target], true);
}

/** Open DOSBox in `dir` without running anything (MASM-v6.15 "open emulator"). */
async function openDosboxAt(
    box: DOSBox,
    context: vscode.ExtensionContext,
    dir: string
): Promise<void> {
    await startDosbox(box, context, dir, []);
}

// ─── Entry Point ─────────────────────────────────────────────────

/**
 * Extension activation function (Desktop version).
 *
 * Registers three commands, dispatching to DOSBox or jsdos based on the configured emulator type.
 */
export async function activate(context: vscode.ExtensionContext) {
    statusBar.activate(context);
    const jsdos_api = activateJSdos(context);
    const dosbox_api = await activateDosbox(context);
    /** Pick the instance that matches the configured emulator. */
    const pickBox = () =>
        config.getEmulator() === DosEmulatorType.dosboxX
            ? dosbox_api.dosboxX
            : dosbox_api.dosbox;
    // ML 6.15 compiles on Windows; the emulator is only used to run the result
    const win32 = activateWin32(context, async (exePath, debugMode) => {
        await runExeInDosbox(pickBox(), context, exePath, debugMode);
    });
    const cis = new CIManager(context);
    const diag = Diag.activate(context);

    async function handleAction(actionType: ActionType, uri: vscode.Uri, compileOnly = false) {
        if (config.getAssembler() === "MASM-v6.15") {
            if (actionType === ActionType.open) {
                const folder =
                    vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath ??
                    path.dirname(uri.fsPath);
                await openDosboxAt(pickBox(), context, folder);
                return;
            }
            if (compileOnly) {
                await win32.build(uri);
            } else if (actionType === ActionType.run) {
                await win32.run(uri);
            } else {
                await win32.debug(uri);
            }
            return;
        }
        const emulator = config.getEmulator();

        // DOSBox path
        if (emulator === DosEmulatorType.dosbox) {
            const box = dosbox_api.dosbox;
            const config = await loadDosasmConfig(uri);
            const ctx = await makeDosboxContext(actionType, uri, context, config);
            const runResult = await runDosbox(context, ctx, box, compileOnly);
            const diagResult = await Diag.messageDiagnose(runResult.message, ctx.doc, diag);
            return { message: runResult.message, error: diagResult.error, warn: diagResult.warn, result: runResult.result };
        }

        // DOSBox path
        if (emulator === DosEmulatorType.dosboxX) {
            const box = dosbox_api.dosboxX;
            const config = await loadDosasmConfig(uri);
            const ctx = await makeDosboxContext(actionType, uri, context, config);
            const runResult = await runDosboxX(context, ctx, box, compileOnly);
            const diagResult = await Diag.messageDiagnose(runResult.message, ctx.doc, diag);
            return { message: runResult.message, error: diagResult.error, warn: diagResult.warn, result: runResult.result };
        }

        // jsdos path
        if (emulator === DosEmulatorType.jsdos || emulator === DosEmulatorType.jsdosX) {
            const useX = emulator === DosEmulatorType.jsdosX;
            return runJsdos(context, actionType, uri, cis, useX, jsdos_api, diag);
        }
    }

    context.subscriptions.push(
        vscode.commands.registerCommand("masm-studio.openEmulator", (uri: vscode.Uri) => handleAction(ActionType.open, uri)),
        vscode.commands.registerCommand("masm-studio.runASM", (uri: vscode.Uri) => handleAction(ActionType.run, uri)),
        vscode.commands.registerCommand("masm-studio.debugASM", (uri: vscode.Uri) => handleAction(ActionType.debug, uri)),
        vscode.commands.registerCommand("masm-studio.compileASM", (uri: vscode.Uri) =>
            handleAction(ActionType.run, uri, true)
        ),
        vscode.commands.registerCommand("masm-studio.buildWin32", (uri: vscode.Uri) => win32.build(uri)),
        vscode.commands.registerCommand("masm-studio.runWin32", (uri: vscode.Uri) => win32.run(uri))
    );
}