/* How the x64 preset reads instructions. The expected texts come from another disassembler, Microsoft's dumpbin. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const E = require('../src/engine.js');

// What the second layer of a preset reads in bytes that are all code: one text per character, with its position
async function read(file, bytes) {
  const preset = JSON.parse(fs.readFileSync(path.join(__dirname, `../presets/${file}.archeos.json`), 'utf8')),
    // Here the code starts at the same place in the file and in memory
    pieces = new Map(preset.pieces.map(p => [p.name, /^(GAP|ECART)$/.test(p.name) ? '0' : p.text])),
    tables = new Map(preset.tables.map(t => [t.name, E.parseTable(t.text)])),
    [head, code] = preset.layers,
    of = group => new Set(head.rules.filter(r => !!r.group === group).map(r => r.name)),
    doc = E.makeDoc(Uint8Array.from(bytes), 'bytes'),
    base = E.baseLayer(doc),
    rules = code.rules.map((r, i) => ({
      ...E.expandRule(r, pieces),
      id: 'r' + i,
      inside: '',
      place: '',
      placeName: ''
    })),
    layer = await E.runChain(
      base,
      rules.map(r => E.compileRule(r, base, doc, of(false), of(true), tables))
    );
  return Array.from({ length: layer.S.length }, (_, i) => [
    layer.S[i],
    E.translate(doc, layer, layer.S[i], layer.E[i]).trim().replace(/\s+/g, ' ')
  ]);
}
const PRESETS = ['windows-x64-executable-complete', 'executable-windows-x64-complet'],
  hex = s => s.split(' ').map(b => parseInt(b, 16)),
  reads = async (list, file = PRESETS[0]) => {
    for (const [bytes, ...texts] of list)
      assert.deepEqual(
        (await read(file, hex(bytes))).map(([, t]) => t),
        texts,
        bytes
      );
  };

test('REX.W wins over the 16-bit prefix', async () => {
  await reads([
    ['66 0F 41 DD', 'CMOVNO BX, BP'],
    ['66 41 0F 41 DD', 'CMOVNO BX, R13W'],
    ['66 49 0F 41 DD', 'DATA16', 'CMOVNO RBX, R13'],
    ['66 4D 0F 41 22', 'DATA16', 'CMOVNO R12, [R10]'],
    ['66 48 0F B1 30', 'DATA16', 'CMPXCHG [RAX], RSI'],
    ['66 0F B1 30', 'CMPXCHG [RAX], SI'],
    ['F3 41 0F AE F5', 'UMONITOR R13'],
    ['F2 41 0F AE F5', 'UMWAIT R13D']
  ]);
});

test('an address calculated on 32 bits shows 32-bit registers', async () => {
  const list = [
    ['67 8D 04 0A', 'LEA EAX, [EDX+ECX*1]'],
    ['67 47 8D 14 52', 'LEA R10D, [R10D+R10D*2]'],
    ['67 49 8D 45 00', 'LEA RAX, [R13D]'],
    ['67 66 8B 00', 'MOV AX, [EAX]'],
    ['66 67 8B 00', 'MOV AX, [EAX]'],
    ['66 67 0F 6F 0A', 'MOVDQA XMM1, [EDX]'],
    ['67 66 0F 6F 0A', 'MOVDQA XMM1, [EDX]'],
    ['F2 67 0F 10 0A', 'MOVSD XMM1, [EDX]'],
    ['67 C4 C1 6C 58 0C 81', 'VADDPS YMM1, YMM2, YMMWORD [R9D+EAX*4]'],
    ['67 DD 40 04', 'FLD QWORD [EAX + 4]'],
    ['67 E3 00', 'JECXZ 3'],
    ['E3 00', 'JRCXZ 2'],
    ['67 A1 44 33 22 11', 'MOV EAX, [0x11223344]'],
    ['8D 04 0A', 'LEA EAX, [RDX+RCX*1]']
  ];
  for (const file of PRESETS) await reads(list, file);
});

test('a jump table that is not aligned does not stop the reading', async () => {
  const entry = n => [n & 0xff, n >> 8, 0, 0],
    // jmp, nop, a table from the position 6, then mov rcx, [rcx+10h] ; ret
    code = [0xe9, 0, 0, 0, 0, 0x90],
    after = [0x48, 0x8b, 0x49, 0x10, 0xc3],
    table = [0x1234, 0x1256, 0x1278, 0x129a, 0x12bc].flatMap(entry),
    got = await read(PRESETS[0], [...code, ...table, ...after]);
  assert.deepEqual(got.slice(-3), [
    [6, 'JUMP TABLE, 5 addresses'],
    [26, 'MOV RCX, [RCX + 16]'],
    [30, 'RET']
  ]);
  // The entries can lead to two distant parts of the program
  const far = [0x11234, 0x1256, 0x11278, 0x1129a, 0x112bc].flatMap(n => [n & 0xff, (n >> 8) & 0xff, n >> 16, 0]),
    two = await read(PRESETS[0], [...code, ...far, ...after]);
  assert.deepEqual(two.slice(-3), got.slice(-3));
  // A long table can lead far away, to a part of the program that is rarely used
  const away = Array.from({ length: 8 }, (_, i) => [0x10 + i, 0x17, 0x5b, 0]).flat(),
    long = await read(PRESETS[0], [...code, 0x90, 0x90, ...away, ...after]);
  assert.deepEqual(
    long.slice(-3).map(([, t]) => t),
    ['JUMP TABLE, 8 addresses', 'MOV RCX, [RCX + 16]', 'RET']
  );
  // Code that repeats itself every 4 bytes is not a table: jmp, then mov dword ptr [rdx], n
  const same = await read(
    PRESETS[0],
    [3, 11, 1, 9, 16, 2, 8, 5].flatMap(n => [0xeb, 8, 0xc7, 2, n, 0, 0, 0])
  );
  assert.equal(same.length, 16);
  const nops = await read(PRESETS[0], Array.from({ length: 8 }, () => [0x0f, 0x1f, 0x40, 0]).flat());
  assert.equal(nops.length, 8);
});
