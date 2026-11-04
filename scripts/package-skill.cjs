// Builds dist-skill/hero-browser.zip from skills/hero-browser/ for marketplaces such as Agensi.
//   npm run skill:pack
// The zip has one top-level folder named after the skill (it must match `name:` in SKILL.md).
// Pure Node, no external zip tool needed (Node 22+ for zlib.crc32).
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const name = 'hero-browser';
const skillDir = path.join(root, 'skills', name);
const outDir = path.join(root, 'dist-skill');
const zipPath = path.join(outDir, name + '.zip');

const skillMd = path.join(skillDir, 'SKILL.md');
if (!fs.existsSync(skillMd)) { console.error('Missing ' + skillMd); process.exit(1); }
const front = fs.readFileSync(skillMd, 'utf8').split('---')[1] || '';
const declared = /^name:\s*(.+)$/m.exec(front);
if (!declared || declared[1].trim() !== name) {
  console.error('Frontmatter name must equal the folder name "' + name + '".');
  process.exit(1);
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  }).sort();
}

const files = walk(skillDir).map(full => ({
  entry: name + '/' + path.relative(skillDir, full).split(path.sep).join('/'),
  data: fs.readFileSync(full)
}));

const DOS_TIME = 0, DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // fixed timestamp keeps the zip reproducible
const parts = [];
const central = [];
let offset = 0;
for (const f of files) {
  const nameBuf = Buffer.from(f.entry, 'utf8');
  const packed = zlib.deflateRawSync(f.data, { level: 9 });
  const crc = zlib.crc32(f.data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8); local.writeUInt16LE(DOS_TIME, 10); local.writeUInt16LE(DOS_DATE, 12);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(f.data.length, 22);
  local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
  parts.push(local, nameBuf, packed);

  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8);
  cd.writeUInt16LE(8, 10); cd.writeUInt16LE(DOS_TIME, 12); cd.writeUInt16LE(DOS_DATE, 14);
  cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(packed.length, 20); cd.writeUInt32LE(f.data.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(offset, 42);
  central.push(cd, nameBuf);
  offset += local.length + nameBuf.length + packed.length;
}
const cdBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(zipPath, Buffer.concat([...parts, cdBuf, end]));
console.log('Created ' + path.relative(root, zipPath) + ' (' + files.length + ' files)');
files.forEach(f => console.log('  ' + f.entry));
