/**
 * Add Chinese translations to resources/hoverinfo.parsed.md.
 *
 * Only entries without `i18n:zh-cn` are touched; the English text is kept as
 * info[0] and the Chinese text is appended as info[1] (the parser picks the
 * right index from `env.language`).
 *
 * Run: node dev/add-zh-hover.js
 */
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "resources", "hoverinfo.parsed.md");

/** keyword -> Chinese description */
const zh = {
    // 数据传送
    mov: "数据传送指令：把源操作数的值复制到目的操作数（两个操作数不能同时为内存）。",
    xchg: "交换指令：交换两个操作数的内容。",
    lea: "取有效地址：把源操作数的偏移地址（而不是内容）装入目的寄存器。",
    push: "压栈：SP 减 2，把 16 位操作数写入栈顶。",
    pop: "出栈：从栈顶取出 16 位数据，SP 加 2。",
    pushf: "把标志寄存器 FLAGS 压入堆栈。",
    popf: "从堆栈弹出数据到标志寄存器 FLAGS。",
    pusha: "把所有通用寄存器（AX..DI）依次压栈（80286 及以上）。",
    popa: "依次弹出所有通用寄存器的值（80286 及以上）。",
    in: "从指定端口读取数据到 AL/AX/EAX。",
    out: "把 AL/AX/EAX 的数据输出到指定端口。",
    ins: "串输入：从端口读入数据并写入 ES:[DI]。",
    outs: "串输出：把 DS:[SI] 的数据输出到端口。",
    // 算术
    mul: "无符号乘法：8 位时为 AL×操作数→AX，16 位时为 AX×操作数→DX:AX。",
    imul: "有符号乘法，结果格式与 MUL 相同但按补码解释。",
    div: "无符号除法：DX:AX÷操作数，商在 AX、余数在 DX。",
    idiv: "有符号除法，商和余数的符号遵循被除数。",
    neg: "求补指令：用 0 减去操作数（相当于取负）。",
    xadd: "交换并相加：先交换两个操作数，再把和存入目的操作数（486 及以上）。",
    cmpxchg: "比较并交换：比较累加器与目的操作数，相等则把源写入目的（486 及以上）。",
    // 逻辑与移位
    not: "按位取反，不影响标志位。",
    shl: "逻辑左移，最低位补 0，移出的最高位进 CF。",
    shr: "逻辑右移，最高位补 0，移出的最低位进 CF。",
    sal: "算术左移，效果与 SHL 相同。",
    sar: "算术右移，最高位保持符号位不变。",
    rol: "循环左移，移出的位同时进入 CF 和最低位。",
    ror: "循环右移，移出的位同时进入 CF 和最高位。",
    rcl: "带进位循环左移，CF 参与循环。",
    rcr: "带进位循环右移，CF 参与循环。",
    shld: "双精度左移：把源操作数的高位补入目的操作数（386 及以上）。",
    shrd: "双精度右移：把源操作数的低位补入目的操作数（386 及以上）。",
    // 循环与转移
    loop: "循环指令：CX 减 1，若 CX≠0 则跳转到标号。",
    loopz: "循环：CX 减 1，若 CX≠0 且 ZF=1 则跳转。",
    loopnz: "循环：CX 减 1，若 CX≠0 且 ZF=0 则跳转。",
    // 标志位
    clc: "清除进位标志 CF。",
    stc: "设置进位标志 CF。",
    cmc: "把进位标志 CF 取反。",
    cld: "清除方向标志 DF，串操作时地址递增。",
    std: "设置方向标志 DF，串操作时地址递减。",
    lahf: "把 FLAGS 的低 8 位装入 AH。",
    sahf: "把 AH 的内容装入 FLAGS 的低 8 位。",
    // 其他指令
    nop: "空操作，不改变任何寄存器或标志。",
    hlt: "停机，CPU 暂停执行直到发生中断。",
    wait: "等待指令，直到 TEST 引脚有效（用于协处理器同步）。",
    fwait: "等待协处理器就绪，等价于 WAIT。",
    leave: "退出栈帧：MOV SP,BP 后 POP BP，与 ENTER 配对使用。",
    bound: "边界检查：检查数组下标是否在上下界之间，越界触发 INT 5（386 及以上）。",
    // 串操作
    movs: "串传送：把 DS:[SI] 的内容复制到 ES:[DI]，按 DF 自动调整指针。",
    movsb: "串传送（字节）：复制 1 字节并调整 SI/DI。",
    movsw: "串传送（字）：复制 1 个字并调整 SI/DI。",
    movsd: "串传送（双字）：复制 4 字节并调整 SI/DI。",
    cmps: "串比较：比较 DS:[SI] 与 ES:[DI]，结果影响标志位。",
    cmpsb: "串比较（字节）。",
    cmpsw: "串比较（字）。",
    cmpsd: "串比较（双字）。",
    scas: "串扫描：用 AL/AX/EAX 与 ES:[DI] 比较，常配合 REPNE 查找字符。",
    scasb: "串扫描（字节）。",
    scasw: "串扫描（字）。",
    scasd: "串扫描（双字）。",
    stos: "串存储：把 AL/AX/EAX 写入 ES:[DI]，常用于填充内存。",
    stosb: "串存储（字节）。",
    stosw: "串存储（字）。",
    stosd: "串存储（双字）。",
    lods: "串装入：把 DS:[SI] 的内容装入 AL/AX/EAX。",
    lodsb: "串装入（字节）。",
    lodsw: "串装入（字）。",
    lodsd: "串装入（双字）。",
    insb: "串输入（字节）：从端口读入 1 字节到 ES:[DI]。",
    insw: "串输入（字）。",
    insd: "串输入（双字）。",
    outsb: "串输出（字节）：把 DS:[SI] 的 1 字节输出到端口。",
    outsw: "串输出（字）。",
    outsd: "串输出（双字）。",
    // 其余常用
    into: "溢出中断：若 OF=1 则执行 INT 4。",
    daa: "十进制调整（加法后）：把 AL 中的结果修正为合法的 BCD 数。",
    das: "十进制调整（减法后）：把 AL 修正为合法的 BCD 数。",
    aaa: "ASCII 调整（加法后）：修正 AL 并影响 AH。",
    aas: "ASCII 调整（减法后）。",
    aam: "ASCII 调整（乘法后）：AL 除以 10，商在 AH、余数在 AL。",
    aad: "ASCII 调整（除法前）：把 AH×10+AL 放回 AL。",
    pushfw: "压入 16 位 FLAGS（与 PUSHF 相同）。",
    pushfd: "压入 32 位 EFLAGS。",
    popfw: "从堆栈弹出 16 位到 FLAGS。",
    popfd: "从堆栈弹出 32 位到 EFLAGS。",
    les: "装入远指针：把内存中的指针装入 ES 和通用寄存器。",
    lds: "装入远指针：把内存中的指针装入 DS 和通用寄存器。",
    lfs: "装入远指针到 FS（386 及以上）。",
    lgs: "装入远指针到 GS（386 及以上）。",
    lss: "装入远指针到 SS（386 及以上）。",
    le: "浮点比较后“小于或等于”时跳转。",
    ge: "浮点比较后“大于或等于”时跳转。",
    // 汇编伪指令
    model: "定义程序的内存模型，例如 `.model small`、`.model flat`。",
    stack: "定义堆栈段及其大小，例如 `.stack 100h`。",
    far: "远（FAR）调用或远指针，包含段地址和偏移地址。",
    near: "近（NEAR）调用或近指针，只含偏移地址。",
    this: "类型运算符：返回当前地址处的变量类型。",
    width: "指定结构字段的位宽（MASM 结构定义）。",
    length: "返回数组或变量的元素个数。",
};

// Normalise line endings so the block regex (which expects `\n`) matches
const source = fs.readFileSync(target, "utf8").replace(/\r\n/g, "\n");
const blocks = source.split(/(?=<!--)/);
let added = 0;
const missing = [];

const out = blocks.map((block) => {
    const head = /<!--\s*([\s\S]*?)\s*-->\n([\s\S]*)$/.exec(block);
    if (!head) {
        return block;
    }
    const [, meta, content] = head;
    const keyword = /keyword:([^\s,]+)/.exec(meta);
    if (!keyword) {
        return block;
    }
    const word = keyword[1].toLowerCase();
    if (/i18n:/.test(meta)) {
        return block;
    }
    const translation = zh[word];
    if (!translation) {
        missing.push(word);
        return block;
    }
    const english = content.replace(/\n---\s*$/, "").trimEnd();
    // keep the syntax hint (if any) in the Chinese entry as well
    const syntaxLine = /^syntax:[^\n]*$/im.exec(english);
    const chinese = syntaxLine ? `${translation}\n\n${syntaxLine[0]}` : translation;
    added += 1;
    return `<!-- ${meta} i18n:zh-cn -->\n${english}\n---\n${chinese}\n\n`;
});

fs.writeFileSync(target, out.join(""), "utf8");
console.log(`translated ${added} entries`);
console.log(`still English: ${missing.join(" ")}`);
