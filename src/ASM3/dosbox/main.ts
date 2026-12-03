import * as vscode from "vscode";
import * as db from "./dosbox";
import * as cp from "child_process";
import { Conf } from "./conf";
import * as nodefs from "fs";
import * as path from "path";
import { logger } from "../../utils/logger";
import { getStorageBasePath } from "../config";
export { DOSBox } from "./dosbox";

const fs = vscode.workspace.fs;

/** Cached auto-detected config path, used to log it only once. */
let detectedConfPath: string | null = null;

/**
 * Look for the DOSBox config the user already has on disk.
 * DOSBox 0.74 on Windows writes it to `%LOCALAPPDATA%\DOSBox\dosbox-<ver>.conf`.
 */
function detectSystemDosboxConf(): string | null {
  if (process.platform !== "win32") {
    return null;
  }
  const dirs = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "DOSBox") : "",
    process.env.APPDATA ? path.join(process.env.APPDATA, "DOSBox") : "",
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, "AppData", "Local", "DOSBox")
      : "",
  ].filter((dir) => dir.length > 0);

  const candidates: { file: string; mtime: number }[] = [];
  for (const dir of dirs) {
    if (!nodefs.existsSync(dir)) {
      continue;
    }
    let entries: string[];
    try {
      entries = nodefs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const lower = entry.toLowerCase();
      if (!lower.startsWith("dosbox") || !lower.endsWith(".conf")) {
        continue;
      }
      const full = path.join(dir, entry);
      try {
        candidates.push({ file: full, mtime: nodefs.statSync(full).mtimeMs });
      } catch {
        // unreadable entry: ignore
      }
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  // Prefer the most recently used config when several versions are installed
  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates[0].file;
}

/**
 * Resolve the DOSBox configuration template.
 *
 * Priority: explicit `masmtasm.dosbox.confPath` → auto-detected system config
 * → built-in template. `builtin` forces the bundled template.
 */
export function resolveConfTemplatePath(
  context: vscode.ExtensionContext
): vscode.Uri {
  const builtin = vscode.Uri.joinPath(
    context.extensionUri,
    "resources/dosbox/dosbox-0.74.conf"
  );
  const custom = vscode.workspace
    .getConfiguration("masmtasm")
    .get<string>("dosbox.confPath", "")
    .trim();
  if (custom) {
    return custom.toLowerCase() === "builtin" ? builtin : vscode.Uri.file(custom);
  }

  const detected = detectSystemDosboxConf();
  if (detected) {
    if (detectedConfPath !== detected) {
      detectedConfPath = detected;
      logger.channel(`using system DOSBox config: ${detected}\n`);
    }
    return vscode.Uri.file(detected);
  }
  return builtin;
}

/**
 * True when the bundled template is in use, i.e. neither `dosbox.confPath` nor
 * an auto-detected system config is available.
 */
export function isBuiltinConf(context: vscode.ExtensionContext): boolean {
  return (
    resolveConfTemplatePath(context).fsPath ===
    vscode.Uri.joinPath(
      context.extensionUri,
      "resources/dosbox/dosbox-0.74.conf"
    ).fsPath
  );
}

/** Conf used by the DOSBox-X instance, remembered so each run can reload it. */
let activeDosboxXConf: vscode.Uri | null = null;

/** The conf DOSBox-X was activated with (user file or generated template). */
export function getDosboxXConfPath(): vscode.Uri | null {
  return activeDosboxXConf;
}

/** Look for the DOSBox-X conf the user already has on disk. */
function detectDosboxXConf(): string | null {
  const candidates: string[] = ["C:\\DOSBox-X\\dosbox-x.conf"];
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, "DOSBox-X", "dosbox-x.conf"));
  }
  if (process.env.APPDATA) {
    candidates.push(path.join(process.env.APPDATA, "DOSBox-X", "dosbox-x.conf"));
  }
  return firstExistingFile(candidates);
}

/**
 * Resolve the DOSBox-X conf template.
 *
 * Priority: `masmtasm.dosboxX.confPath` → auto-detected user conf → built-in
 * template. Using the user's own conf keeps their TTF/中文 font, window size
 * and other settings instead of the English defaults.
 */
export function resolveDosboxXConfTemplate(context: vscode.ExtensionContext): {
  uri: vscode.Uri;
  userProvided: boolean;
} {
  const configured = (
    vscode.workspace.getConfiguration("masmtasm").get<string>("dosboxX.confPath", "") || ""
  ).trim();
  if (configured && nodefs.existsSync(configured)) {
    return { uri: vscode.Uri.file(configured), userProvided: true };
  }
  const detected = detectDosboxXConf();
  if (detected) {
    logger.channel(`using system DOSBox-X config: ${detected}\n`);
    return { uri: vscode.Uri.file(detected), userProvided: true };
  }
  const builtin = vscode.Uri.joinPath(
    context.extensionUri,
    "resources/dosbox-x/dosbox-x.reference.full.conf"
  );
  return { uri: builtin, userProvided: false };
}

function firstExistingFile(candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (candidate && nodefs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Common install locations when the binary is not on PATH. */
function detectDosboxBinary(): string | null {
  return firstExistingFile([
    "C:\\Program Files (x86)\\DOSBox-0.74-3\\DOSBox.exe",
    "C:\\Program Files\\DOSBox-0.74-3\\DOSBox.exe",
  ]);
}

function detectDosboxXBinary(): string | null {
  return firstExistingFile([
    "C:\\DOSBox-X\\dosbox-x.exe",
    "C:\\Program Files\\DOSBox-X\\dosbox-x.exe",
    "C:\\Program Files (x86)\\DOSBox-X\\dosbox-x.exe",
  ]);
}

/**
 * Replace the bare command name with the detected absolute path, keeping any
 * extra arguments the user configured.
 */
function ensureCommand(cmd: string, name: string, resolved: string | null): string {
  const trimmed = cmd.trim();
  if (!resolved) {
    return trimmed;
  }
  if (trimmed === name || trimmed.startsWith(name + " ")) {
    return `"${resolved}"` + trimmed.slice(name.length);
  }
  return trimmed;
}

function updateDosboxConf(
  box: db.DOSBox,
  confSting: string,
  context: vscode.ExtensionContext
) {
  const settings = vscode.workspace.getConfiguration("masmtasm");
  // Only the bundled template receives the extension's default overrides.
  // A user/system conf keeps its own [sdl]/[cpu]/... settings, because those
  // are exactly what the user configured (window size, output driver, cycles…).
  if (confSting === "dosbox.config" && !isBuiltinConf(context)) {
    const inspected = settings.inspect(confSting);
    const explicit = Boolean(
      inspected?.globalValue ||
        inspected?.workspaceValue ||
        inspected?.workspaceFolderValue
    );
    if (!explicit) {
      return;
    }
  }
  const dosboxConf: { [id: string]: string } | undefined =
    settings.get(confSting);
  if (dosboxConf) {
    for (const id in dosboxConf) {
      const [section, key] = id.toLowerCase().split(".");
      const value = dosboxConf[id];
      box.updateConf(section, key, value);
    }
  }
}

async function createDosboxXlocalConf(context: vscode.ExtensionContext, basedConfPath: vscode.Uri) {
  let confPath = basedConfPath;
  if (process.platform === "win32" && nodefs.existsSync("C:\\Windows\\Fonts\\simkai.ttf")) {
    const text = await fs.readFile(basedConfPath);
    const conf = new Conf(text.toString());
    conf.update("sdl", "output", "ttf");
    conf.update("log", "logfile", "dosbox-x_zh.log");
    conf.update("config", "country", "86,936");
    conf.update(
      "ttf",
      "font",
      "C:\\Windows\\Fonts\\simkai.ttf"
    );
    conf.update(
      "dosbox",
      "language",
      context.asAbsolutePath("resources/dosbox-x/zh_CN.lng")
    );
    conf.update("dosbox", "working directory option", "noprompt");
    const newText = new TextEncoder().encode(conf.toString());

    const boxXzh = vscode.Uri.joinPath(
      context.extensionUri,
      "resources/dosbox-x/zh-CN/dosbox-x.conf"
    );
    await fs.writeFile(boxXzh, newText);

    const _lang: string | undefined = vscode.workspace
      .getConfiguration("masm-tasm")
      .get("dosboxX.lang");
    const lang = _lang === "follow" ? vscode.env.language : _lang;
    switch (lang) {
      case "zh-cn":
        confPath = boxXzh;
    }
  }
  return confPath;
}

export async function activateDosbox(context: vscode.ExtensionContext) {
  const dosboxConfigurationFile = {
    box: vscode.Uri.joinPath(
      context.extensionUri,
      "resources/dosbox/dosbox-0.74.conf"
    ),
    boxX: vscode.Uri.joinPath(
      context.extensionUri,
      "resources/dosbox-x/dosbox-x.reference.full.conf"
    ),
  };



  const _cmd: string | undefined = vscode.workspace
    .getConfiguration("masmtasm")
    .get("command.dosbox");
  const _paths:string[]|undefined=vscode.workspace.getConfiguration("masmtasm").get("paths.dosbox");
  const cmd = ensureCommand(_cmd ? _cmd : "dosbox", "dosbox", detectDosboxBinary());
  const confpath = vscode.Uri.joinPath(getStorageBasePath(context), "dosbox.conf");
  const dosbox = new db.DOSBox(cmd, confpath);
  if(_paths){
    dosbox.paths=_paths;
  }

  await dosbox.setConf(resolveConfTemplatePath(context));

  const _xcmd: string | undefined = vscode.workspace
    .getConfiguration("masmtasm")
    .get("command.dosboxX");
  const _xpaths:string[]|undefined=vscode.workspace.getConfiguration("masmtasm").get("paths.dosboxX");
  const xcmd = ensureCommand(
    _xcmd ? _xcmd : "dosbox-x -nopromptfolder",
    "dosbox-x",
    detectDosboxXBinary()
  );
  const xconfpath = vscode.Uri.joinPath(
    getStorageBasePath(context),
    "dosbox-x.conf"
  );
  const dosboxX = new db.DOSBox(xcmd, xconfpath);
  if(_xpaths){
    dosboxX.paths=_xpaths;
  }


  const xTemplate = resolveDosboxXConfTemplate(context);
  const confPath = xTemplate.userProvided
    ? xTemplate.uri
    : await createDosboxXlocalConf(context, dosboxConfigurationFile.boxX);
  activeDosboxXConf = confPath;
  await dosboxX.setConf(confPath);
  nodefs.mkdirSync(context.logUri.fsPath, { recursive: true });
  const dosboxXlog = vscode.Uri.joinPath(context.logUri, "dosbox-x.log");
  dosboxX.updateConf("log", "logfile", dosboxXlog.fsPath);
  logger.channel("dosbox-x log at: " + dosboxXlog.fsPath + "\n");

  updateDosboxConf(dosbox, "dosbox.config", context);
  updateDosboxConf(dosboxX, "dosboxX.config", context);
  vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration("masmtasm.dosbox.config")) {
      updateDosboxConf(dosbox, "dosbox.config", context);
    }
    if (e.affectsConfiguration("masmtasm.dosboxX.config")) {
      updateDosboxConf(dosboxX, "dosboxX.config", context);
    }
  });

  let disposable1 = vscode.commands.registerCommand(
    "masm-studio.openDosbox",
    (params?: string[], cpHandler?: (p: cp.ChildProcess) => void) => {
      return dosbox.run(params, cpHandler);
    }
  );
  let disposable2 = vscode.commands.registerCommand(
    "masm-studio.openDosboxX",
    (params?: string[], cpHandler?: (p: cp.ChildProcess) => void) => {
      return dosboxX.run(params, cpHandler);
    }
  );

  context.subscriptions.push(disposable1, disposable2);

  return {
    dosboxConfigurationFile,
    dosbox,
    dosboxX,
  };
}
