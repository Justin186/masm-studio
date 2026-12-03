import * as vscode from "vscode";
import * as os from "os";
import { ActionProfile, Assembler, DosEmulatorType, OverWrite } from "./types";

function masmConfig() {
    return vscode.workspace.getConfiguration("masmtasm");
}

/**
 * Get the configured emulator type.
 *
 * Only local DOSBox is enabled for now: js-dos is kept in the code base but not
 * exposed, and DOSBox-X is reserved for the future debugging backend. Any stale
 * value in user settings falls back to DOSBox so the extension keeps working.
 */
export function getEmulator(): DosEmulatorType {
    const raw = masmConfig().get<string>("ASM.emulator", DosEmulatorType.dosbox);
    if (raw === DosEmulatorType.dosbox) {
        return DosEmulatorType.dosbox;
    }
    return DosEmulatorType.dosbox;
}

/** Get the configured assembler type, with MASM → MASM-v5.00 fallback */
export function getAssembler(): Assembler {
    const raw = masmConfig().get<Assembler>("ASM.assembler", "MASM-v5.00");
    const keys = Object.keys(getActions());
    if (keys.includes(raw)) {
        return raw;
    }
    // "MASM" is a legacy alias; older settings may still point at a removed entry
    if (raw === "MASM") {
        for (const candidate of ["MASM-v5.00", "MASM"]) {
            if (keys.includes(candidate)) {
                return candidate as Assembler;
            }
        }
    }
    const fallback = keys.includes("MASM-v5.00") ? "MASM-v5.00" : keys[0];
    if (fallback) {
        vscode.window.showWarningMessage(
            `"${raw}" is not defined in "masmtasm.ASM.actions", falling back to "${fallback}"`
        );
        return fallback as Assembler;
    }
    vscode.window.showErrorMessage(
        `${raw} is not defined in "masmtasm.ASM.actions"`
    );
    throw new Error(`${raw} is not defined in "masmtasm.ASM.actions"`);
}

/** Get all action profiles */
export function getActions(): Record<string, ActionProfile> {
    const actions = masmConfig().get<Record<string, ActionProfile>>("ASM.actions");
    if (!actions) {
        throw new Error('`masmtasm.ASM.actions` is undefined');
    }
    return actions;
}

/** Get the action profile for the current assembler */
export function getAction(): ActionProfile {
    return getActions()[getAssembler()];
}

/**
 * Path of the user-provided DOSBox configuration file.
 * - empty: auto-detect the system DOSBox config, fall back to the built-in template
 * - `builtin`: force the built-in template
 * - anything else: use that file as the template
 */
export function getDosboxConfPath(): string {
    return (masmConfig().get<string>("dosbox.confPath", "") || "").trim();
}

/** DOS drive letter that the real workspace directory is mounted on. */
export function getMountDrive(): string {
    const raw = (masmConfig().get<string>("ASM.mountDrive", "d") || "d").trim().toLowerCase();
    return /^[a-z]$/.test(raw) ? raw : "d";
}

/** Explicit directory to mount; empty means the workspace root of the active file. */
export function getMountPath(): string {
    return (masmConfig().get<string>("ASM.mountPath", "") || "").trim();
}

/**
 * How the extension handles an existing `[autoexec]` section.
 * - `append` (default): keep the user's lines, append the generated commands
 * - `replace`: comment out the user's lines, use only the generated commands
 */
export function getDosboxConfAutoexecMode(): "append" | "replace" {
    return masmConfig().get<"append" | "replace">("dosbox.confAutoexec", "append");
}

/**
 * How the working directory is exposed to DOSBox.
 * - `direct` (default): mount the real workspace directory, compile the source in place
 * - `copy`: copy the active file into an isolated workspace under `ASM.storagePath`
 */
export function getMountMode(): "direct" | "copy" {
    return masmConfig().get<"direct" | "copy">("ASM.mountMode", "direct");
}

/** Whether to save the file before running */
export function getSaveFirst(): boolean {
    return masmConfig().get<boolean>("ASM.savefirst", true);
}

/** What to do after program exits in DOSBox */
export function getDosboxRun(): string {
    return masmConfig().get<string>("dosbox.run", "choose");
}

/** Get DOSBox config overrides */
export function getDosboxConfig(emulator: DosEmulatorType): Record<string, string> | undefined {
    const key = emulator === DosEmulatorType.dosboxX ? "dosboxX.config" : "dosbox.config";
    return masmConfig().get<Record<string, string>>(key);
}

/**
 * Get the base storage path for temporary files.
 *
 * Resolution order:
 * 1. If the user setting "masmtasm.ASM.storagePath" is a non-empty string:
 *    - If it equals "__globalStorage__", use the extension's globalStorageUri
 *    - Otherwise, use the user-specified path directly
 * 2. Default (empty string): use the system temp directory + "/masm-tasm"
 */
export function getStorageBasePath(context: vscode.ExtensionContext): vscode.Uri {
    const configured = masmConfig().get<string>("ASM.storagePath", "");

    if (configured) {
        if (configured === "__globalStorage__") {
            return context.globalStorageUri;
        }
        // User-specified path — ensure it's absolute
        return vscode.Uri.file(configured);
    }

    // Default: use system temp directory
    const tmpDir = os.tmpdir();
    return vscode.Uri.file(tmpDir + "/masm-tasm");
}

/**
 * Resolve overwrite entries for the current emulator.
 * Returns a merged ActionProfile with overwrite fields applied.
 */
export function resolveOverwrite(action: ActionProfile): ActionProfile {
    if (!action.overwrite || action.overwrite.length === 0) {
        return action;
    }
    const emulator = getEmulator();
    for (const ow of action.overwrite) {
        if (ow.when.emulator === emulator) {
            return {
                ...action,
                before: ow.before !== undefined ? ow.before : action.before,
                open: ow.open !== undefined ? ow.open : action.open,
                run: ow.run !== undefined ? ow.run : action.run,
                debug: ow.debug !== undefined ? ow.debug : action.debug,
                copyFileAs: ow.copyFileAs !== undefined ? ow.copyFileAs : action.copyFileAs,
            };
        }
    }
    return action;
}