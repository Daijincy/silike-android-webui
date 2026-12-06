// SPDX-License-Identifier: Apache-2.0
const stateRoot = '/guest/private/var';
const catalogPath = 'installd/apps.tsv';
const stateName = 'state-v1';
const magic = 0x53494c31; // SIL1
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function validPath(path) {
    return typeof path === 'string' && path.split('/').every(part => part && part !== '.' && part !== '..' && !part.includes('\0'));
}

function unpack(bytes) {
    if (!bytes?.length) return {entries: [], icons: []};
    if (bytes.length < 8) throw new Error('The saved silike data is incomplete.');
    const header = new DataView(bytes.buffer, bytes.byteOffset, 8);
    const end = 8 + header.getUint32(4);
    if (header.getUint32(0) !== magic || end > bytes.length) throw new Error('Unrecognized silike storage format.');
    const index = JSON.parse(decoder.decode(bytes.subarray(8, end)));
    const records = Array.isArray(index) ? index : index.entries;
    let offset = end;
    const seen = new Map();
    if (!Array.isArray(records)) throw new Error('Invalid silike storage index.');
    const entries = records.map(record => {
        if (!Array.isArray(record) || !validPath(record[0])) throw new Error('Invalid path in saved silike data.');
        const [path, kind, mode, stamp, value] = record;
        const slash = path.lastIndexOf('/');
        if (seen.has(path) || (slash !== -1 && seen.get(path.slice(0, slash)) !== 'dir') ||
            !Number.isInteger(mode) || mode < 0 || mode > 0o7777 || !Number.isSafeInteger(stamp)) {
            throw new Error('Invalid path or metadata in saved silike data.');
        }
        seen.set(path, kind);
        if (kind === 'dir') return {path, kind, mode, stamp};
        if (kind === 'link' && typeof value === 'string') return {path, kind, mode, stamp, target: value};
        if (kind !== 'file' || !Number.isSafeInteger(value) || value < 0 || value > bytes.length - offset) {
            throw new Error('Invalid entry in saved silike data.');
        }
        const data = bytes.subarray(offset, offset + value);
        offset += value;
        return {path, kind, mode, stamp, data};
    });
    if (offset !== bytes.length) throw new Error('The saved silike data has unexpected trailing bytes.');
    return {entries, icons: index.icons ?? []};
}

async function directory() {
    return (await navigator.storage.getDirectory()).getDirectoryHandle('silike', {create: true});
}

export async function readState() {
    const dir = await directory();
    try {
        const handle = await dir.getFileHandle(stateName);
        const file = await handle.getFile();
        return unpack(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
        if (error.name === 'NotFoundError') return unpack(null);
        throw error;
    }
}

export function restoreState(fs, entries) {
    for (const entry of entries) {
        const path = `${stateRoot}/${entry.path}`;
        if (entry.kind === 'dir') fs.mkdir(path, 0o755);
        else if (entry.kind === 'link') {
            if (fs.symlink(entry.target, path) !== 0) throw new Error(`Cannot restore symbolic link ${entry.path}.`);
        } else fs.writeFile(path, entry.data);
    }
    for (const entry of entries.toReversed()) {
        if (entry.kind === 'link') continue;
        const path = `${stateRoot}/${entry.path}`;
        fs.utime(path, entry.stamp * 1000, entry.stamp * 1000);
        fs.chmod(path, entry.mode);
    }
}

export function captureState(fs, icons) {
    const records = [], data = [];
    function capture(directory) {
        const parent = directory ? `${stateRoot}/${directory}` : stateRoot;
        for (const name of fs.readdir(parent).filter(name => name !== '.' && name !== '..').sort()) {
            const path = directory ? `${directory}/${name}` : name;
            const file = `${stateRoot}/${path}`;
            const stat = fs.lstat(file);
            const metadata = [stat.mode & 0o7777, stat.mtime];
            const type = stat.mode & 0o170000;
            if (type === 0o040000) {
                records.push([path, 'dir', ...metadata]);
                capture(path);
            } else if (type === 0o100000) {
                const bytes = fs.readFile(file);
                records.push([path, 'file', ...metadata, bytes.length]);
                data.push(bytes);
            } else if (type === 0o120000) {
                records.push([path, 'link', ...metadata, fs.readlink(file)]);
            }
        }
    }
    capture('');
    const index = encoder.encode(JSON.stringify({entries: records, icons: [...icons]}));
    const header = new DataView(new ArrayBuffer(8));
    header.setUint32(0, magic);
    header.setUint32(4, index.length);
    return new Blob([header, index, ...data]);
}

export async function commitState(blob) {
    const handle = await (await directory()).getFileHandle(stateName, {create: true});
    const writer = await handle.createWritable();
    try {
        await writer.write(blob);
        await writer.close();
    } catch (error) {
        await writer.abort().catch(() => {});
        throw error;
    }
}

export function catalog(state) {
    const paths = new Map(state.entries.map(entry => [entry.path, entry.data]));
    const icons = new Map(state.icons);
    const table = paths.get(catalogPath);
    if (!table) return [];
    return decoder.decode(table).trimEnd().split('\n').filter(Boolean).map(row => {
        const [id, name] = row.split('\t');
        const path = icons.get(id);
        const prefix = '/private/var/';
        const icon = path?.startsWith(prefix) ? paths.get(path.slice(prefix.length)) : null;
        return {id, name, icon};
    });
}
