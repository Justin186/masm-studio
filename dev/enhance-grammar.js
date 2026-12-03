/**
 * Enhance syntaxes/assembly.tmLanguage.json:
 * - directives (.MODEL/.CODE/.DATA/.STACK/.386, INCLUDE, EXTERN, IF/ENDIF ...)
 * - labels (name:, name PROC, name DB ...)
 * - stricter numbers (0x.., h/b/o/q suffixes) and strings (no line breaks)
 * - missing instructions (Jcc/CMOVcc/SETcc/system)
 *
 * Run: node dev/enhance-grammar.js
 */
const fs = require("fs");
const path = require("path");

const grammarPath = path.join(__dirname, "..", "syntaxes", "assembly.tmLanguage.json");
const grammar = JSON.parse(fs.readFileSync(grammarPath, "utf8"));

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (list) => list.map(esc).join("|");

grammar.repository.basic = {
    patterns: [
        { name: "constant.numeric.hex", match: "\\b(?:0[xX][0-9A-Fa-f]+|[0-9][0-9A-Fa-f]*[Hh])\\b" },
        { name: "constant.numeric.binary", match: "\\b[01]+[Bb]\\b" },
        { name: "constant.numeric.octal", match: "\\b[0-7]+[OoQq]\\b" },
        { name: "constant.numeric.decimal", match: "\\b[0-9]+[Dd]?\\b" },
        { name: "constant.character", match: "'(?:[^'\\\\]|\\\\.)'" },
        { name: "string.quoted.double", match: '"[^"\\r\\n]*"' },
        { name: "string.quoted.single", match: "'[^'\\r\\n]*'" },
        {
            name: "storage.type.key",
            match: "\\b(?i)(MACRO|ENDM|PROC|ENDP|SEGMENT|ENDS|STRUCT|UNION|RECORD|TYPEDEF)\\b",
        },
    ],
};

const dotDirectives = [
    ".8086", ".186", ".286", ".286P", ".287", ".386", ".386P", ".387",
    ".486", ".486P", ".586", ".586P", ".686", ".686P", ".MMX", ".XMM", ".K3D",
    ".MODEL", ".CODE", ".DATA", ".DATA?", ".CONST", ".STACK",
    ".FARDATA", ".FARDATA?", ".STARTUP", ".EXIT", ".LIST", ".NOLIST", ".ERR",
];

const plainDirectives = [
    "OPTION", "TITLE", "SUBTITLE", "PAGE", "NAME", "END", "ASSUME",
    "INCLUDE", "INCLUDELIB", "PUBLIC", "EXTERN", "EXTRN", "EXTERNDEF", "COMM",
    "PROTO", "INVOKE", "USES", "LOCAL", "PURGE", "COMMENT", "ECHO",
    "ALIGN", "EVEN", "ORG", "LABEL", "GROUP", "GOTO",
    "IF", "IFE", "IFDEF", "IFNDEF", "IFB", "IFNB", "IFIDN", "IFDIF",
    "ELSE", "ELSEIF", "ENDIF", "WHILE", "ENDW", "REPEAT", "REPT", "UNTIL",
    "FOR", "FORC", "EXITM", "PUSHCONTEXT",
];

grammar.repository.directives = {
    patterns: [
        { name: "keyword.other.directive.cpu", match: `(?i)(?:${words(dotDirectives)})(?=[^\\w]|$)` },
        { name: "keyword.other.directive", match: `\\b(?i)(?:${words(plainDirectives)})\\b` },
    ],
};

// Labels use `entity.name.function` (most themes paint it yellow) instead of
// `entity.name.tag` (blue in Dark+/Default Dark, i.e. the same colour as
// instructions) so that labels stand out from mnemonics.
/**
 * Labels and symbol names use a scope no theme knows about
 * (`entity.name.label.asm`) so they keep the default text colour instead of
 * being painted like keywords. `call` targets keep the standard
 * `entity.name.function`, which themes already colour (yellow on dark, brown on
 * light) — that way colours adapt to the active theme automatically.
 */
grammar.repository.label = {
    patterns: [
        {
            name: "entity.name.label.asm",
            match: "(?i)^\\s*([A-Za-z_@$?][\\w@$?]*)(?=\\s+(?:PROC|ENDP|MACRO)\\b)",
        },
        {
            name: "entity.name.label.asm",
            match:
                "(?i)^\\s*([A-Za-z_@$?][\\w@$?]*)(?=\\s+(?:DB|DW|DD|DQ|DF|DT|EQU|LABEL|SEGMENT|ENDS|STRUCT|RECORD)\\b)",
        },
        { name: "entity.name.label.asm", match: "^\\s*([A-Za-z_@$?][\\w@$?]*):" },
    ],
};

/** .MODEL memory models, must be matched before the generic identifier rule */
grammar.repository.modelWord = {
    patterns: [
        {
            name: "constant.language",
            match: "\\b(?i)(tiny|small|compact|medium|large|huge|flat|near|far)\\b",
        },
    ],
};

/**
 * Catch-all for symbol names (label references after `loop`/`call`/`jmp`,
 * data names in `.data`, procedure names, ...). It runs last, so registers,
 * numbers, strings and directives keep their own scopes.
 */
grammar.repository.identifier = {
    patterns: [{ name: "entity.name.label.asm", match: "\\b[A-Za-z_@$?][\\w@$?]*\\b" }],
};

/**
 * Targets of `call` use the standard `entity.name.function` scope, so every
 * theme paints them with its own "function" colour (yellow on dark themes,
 * brown on light ones) instead of a hard-coded value.
 * Lookbehind must be fixed-width, hence one rule per whitespace character.
 */
grammar.repository.callTarget = {
    patterns: [
        { name: "entity.name.type", match: "(?<=\\bcall )[A-Za-z_@$?][\\w@$?]*" },
        { name: "entity.name.type", match: "(?<=\\bcall\\t)[A-Za-z_@$?][\\w@$?]*" },
    ],
};

const extraInstructions = [
    "JAE", "JBE", "JNB", "JNA", "JNBE", "JNAE", "JNGE", "JNLE", "JPE", "JPO", "JNZ",
    "JCXZ", "JECXZ", "LOOPW", "LOOPD",
    "CMOVA", "CMOVAE", "CMOVB", "CMOVBE", "CMOVE", "CMOVG", "CMOVGE", "CMOVL", "CMOVLE",
    "CMOVNE", "CMOVNO", "CMOVNP", "CMOVNS", "CMOVO", "CMOVP", "CMOVS",
    "SETA", "SETAE", "SETB", "SETBE", "SETE", "SETG", "SETGE", "SETL", "SETLE",
    "SETNE", "SETNO", "SETNP", "SETNS", "SETO", "SETP", "SETS",
    "ENTER", "LEAVE", "BOUND", "SYSENTER", "SYSEXIT", "CPUID", "RDTSC",
    "RDMSR", "WRMSR", "INVD", "INVLPG", "WBINVD", "CLTS",
    "LMSW", "SMSW", "SGDT", "SIDT", "LGDT", "LIDT", "SLDT", "LLDT",
    "LTR", "STR", "VERR", "VERW", "ARPL", "LAR", "LSL",
    "PUSHW", "POPW", "PUSHFW", "POPFW",
];

/**
 * Data definition keywords and size operators: DB/DW/OFFSET/WORD PTR/...
 * Painted with the theme's "function" colour (yellow on dark, brown on light)
 * so they stand out from mnemonics and directives.
 */
grammar.repository.dataKeyword = {
    patterns: [
        {
            name: "entity.name.function",
            match:
                "\\b(?i)(DB|DW|DD|DQ|DF|DT|BYTE|SBYTE|WORD|SWORD|DWORD|SDWORD|FWORD|QWORD|TBYTE|PTR|OFFSET|SEG|TYPE|LENGTH|SIZE|DUP)\\b",
        },
    ],
};

grammar.repository.extraInstruction = {
    patterns: [{ name: "keyword.control.other", match: `\\b(?i)(?:${words(extraInstructions)})\\b` }],
};

grammar.patterns = [
    { name: "comment.line.semicolon", match: ";.*$" },
    { include: "#directives" },
    { include: "#label" },
    { include: "#modelWord" },
    { include: "#dataKeyword" },
    { include: "#basic" },
    { include: "#instruction" },
    { include: "#extraInstruction" },
    { include: "#register" },
    { include: "#operator" },
    { include: "#PseudoInstruction" },
    { include: "#MMX" },
    { include: "#callTarget" },
    { include: "#identifier" },
];

// Deliberately keep the standard TextMate scopes (`keyword.control.*`,
// `constant.numeric.*`, `string.quoted.*`, `comment.line.semicolon`, ...) so the
// active colour theme decides the actual colours. Hard-coded colours would look
// wrong when switching between dark and light themes.

fs.writeFileSync(grammarPath, JSON.stringify(grammar, null, 2) + "\n", "utf8");
console.log("updated", grammarPath);
console.log("repository:", Object.keys(grammar.repository).join(", "));
console.log("patterns:", grammar.patterns.length);
