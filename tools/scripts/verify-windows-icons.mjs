import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const digest = (data) => createHash('sha256').update(data).digest('hex');
const official = readFileSync(join(root, 'apps/desktop/build/icon.ico'));

function icoImages(file) {
  const images = [];
  const count = file.readUInt16LE(4);
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + index * 16;
    const offset = file.readUInt32LE(entry + 12);
    const length = file.readUInt32LE(entry + 8);
    images.push(digest(file.subarray(offset, offset + length)));
  }
  return images.sort();
}

function resources(file) {
  const pe = file.readUInt32LE(60);
  if (file.toString('ascii', pe, pe + 4) !== 'PE\0\0') {
    throw new Error('Expected a Windows PE image');
  }
  const sections = file.readUInt16LE(pe + 6);
  const optionalHeader = pe + 24;
  const sectionTable = optionalHeader + file.readUInt16LE(pe + 20);
  const directory = optionalHeader + (file.readUInt16LE(optionalHeader) === 0x20b ? 112 : 96);

  function offsetOf(address) {
    for (let index = 0; index < sections; index += 1) {
      const header = sectionTable + index * 40;
      const start = file.readUInt32LE(header + 12);
      const length = file.readUInt32LE(header + 16);
      if (address >= start && address < start + length) {
        return file.readUInt32LE(header + 20) + address - start;
      }
    }
    throw new Error(`Unmapped PE data at ${address}`);
  }

  const rootOffset = offsetOf(file.readUInt32LE(directory + 16));
  function entries(offset) {
    const table = rootOffset + offset;
    const count = file.readUInt16LE(table + 12) + file.readUInt16LE(table + 14);
    return Array.from({ length: count }, (_, index) => {
      const item = table + 16 + index * 8;
      return {
        id: file.readUInt32LE(item),
        offset: file.readUInt32LE(item + 4) & 0x7fffffff,
      };
    });
  }

  return (type) => {
    const table = entries(0).find(({ id }) => id === type);
    if (table === undefined) return [];
    return entries(table.offset).flatMap(({ id, offset }) => entries(offset).map((language) => {
      const item = rootOffset + language.offset;
      const data = offsetOf(file.readUInt32LE(item));
      return {
        id,
        language: language.id,
        data: file.subarray(data, data + file.readUInt32LE(item + 4)),
      };
    }));
  };
}

const inputs = process.argv.slice(2);
if (inputs.length === 0) {
  throw new Error('Pass one or more paths to Windows executables');
}

const expected = icoImages(official);
for (const input of inputs) {
  const file = readFileSync(resolve(input));
  const resource = resources(file);
  const images = resource(3);
  const groups = resource(14);
  const group = groups[0];
  if (groups.length !== 1 || group === undefined) {
    throw new Error(`Expected exactly one Windows icon group in ${input}`);
  }
  const count = group.data.readUInt16LE(4);
  const references = Array.from({ length: count }, (_, index) => group.data.readUInt16LE(18 + index * 14));
  const actual = images.map(({ data }) => digest(data)).sort();
  if (count !== expected.length || new Set(references).size !== expected.length ||
      references.some((id) => !images.some((image) => image.id === id && image.language === group.language)) ||
      JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Windows icon data differs from the official ICO in ${input}`);
  }
  console.log(JSON.stringify({ file: input, size: file.length, sha256: digest(file), iconImages: count, group: group.id }));
}
