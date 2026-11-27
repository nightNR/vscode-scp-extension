// Builds the IntelliJ-platform plugin zip with the compiler and libraries of a local JetBrains IDE.
// Usage: node intellij/build.js [--ide <IDE directory>] [--out <directory>]
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SOURCES = path.join(__dirname, 'src', 'main');
// Compiles only with CLion or Rider, which ship the classes of intellij.rd.client.
const RD_CLIENT_SOURCES = path.join(__dirname, 'src', 'rdclient');
const { version } = require('../package.json');

function option(name) {
    const i = process.argv.indexOf(name);
    return i < 0 ? undefined : process.argv[i + 1];
}

function fail(message) {
    console.error(message);
    process.exit(1);
}

function findIde() {
    const local = process.env.LOCALAPPDATA ?? '';
    const candidates = [
        option('--ide'),
        process.env.INTELLIJ_IDE,
        ...['CLion', 'IntelliJ IDEA', 'Rider', 'IDEA'].map(name => local && path.join(local, 'Programs', name)),
    ].filter(Boolean);
    const ide = candidates.find(dir => fs.existsSync(path.join(dir, 'build.txt')));
    // An explicitly named IDE must not silently fall back to another one.
    const named = option('--ide') ?? process.env.INTELLIJ_IDE;
    if (!ide || (named && ide !== named)) {
        fail(`No JetBrains IDE found${named ? ` in ${named}` : ''}. Pass --ide <directory> or set INTELLIJ_IDE.`);
    }
    return ide;
}

const filesUnder = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
});

/** language-configuration.json may hold comments; the copy for the IDE is plain JSON. */
function plainJson(file) {
    const text = fs.readFileSync(file, 'utf8')
        .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match, string) => string ?? '');
    return JSON.stringify(JSON.parse(text), null, 2) + '\n';
}

/** A zip (and therefore jar) archive of [name, content] pairs. */
function zip(entries) {
    const files = [];
    const directory = [];
    let offset = 0;
    for (const [name, content] of entries) {
        const nameBytes = Buffer.from(name, 'utf8');
        const packed = zlib.deflateRawSync(content, { level: 9 });
        const common = Buffer.alloc(26);
        common.writeUInt16LE(20, 0);            // version needed
        common.writeUInt16LE(0x0800, 2);        // names are UTF-8
        common.writeUInt16LE(8, 4);             // deflate
        common.writeUInt32LE(0x00210000, 6);    // 1980-01-01, so equal input gives an equal archive
        common.writeUInt32LE(zlib.crc32(content), 10);
        common.writeUInt32LE(packed.length, 14);
        common.writeUInt32LE(content.length, 18);
        common.writeUInt16LE(nameBytes.length, 22);
        const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, nameBytes, packed]);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);           // version made by
        common.copy(central, 6);
        central.writeUInt32LE(offset, 42);
        directory.push(central, nameBytes);
        files.push(local);
        offset += local.length;
    }
    const directoryBytes = Buffer.concat(directory);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directoryBytes.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...files, directoryBytes, end]);
}

function compile(ide, sourceDir, classes) {
    const javac = path.join(ide, 'jbr', 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac');
    if (!fs.existsSync(javac)) fail(`No compiler at ${javac}`);
    const textmate = path.join(ide, 'plugins', 'textmate-plugin', 'lib');
    const classpath = [path.join(ide, 'lib'), textmate, path.join(textmate, 'modules')]
        .filter(dir => fs.existsSync(dir))
        .map(dir => path.join(dir, '*'))
        .join(path.delimiter);
    const sources = filesUnder(sourceDir).filter(file => file.endsWith('.java'));
    fs.rmSync(classes, { recursive: true, force: true });
    fs.mkdirSync(classes, { recursive: true });
    // Java 21 is what the oldest supported IDE (build 261) runs on.
    execFileSync(javac, [
        '--release', '21', '-encoding', 'UTF-8', '-proc:none', '-Xlint:deprecation',
        '-classpath', classpath, '-d', classes, ...sources,
    ], { stdio: 'inherit' });
}

const ide = findIde();
const out = path.resolve(option('--out') ?? path.join(__dirname, 'dist'));
console.log(`IDE: ${ide} (${fs.readFileSync(path.join(ide, 'build.txt'), 'utf8').trim()})`);

execFileSync(process.execPath, [path.join(ROOT, 'tools', 'build.js')], { stdio: 'inherit' });

const entry = (name, file) => [name, fs.readFileSync(file)];
const relative = (base, file) => path.relative(base, file).split(path.sep).join('/');

/** Compiles one source set and packs it, together with its resources, into a jar. */
function jarOf(sourceSet, classes) {
    compile(ide, path.join(sourceSet, 'java'), classes);
    const resources = path.join(sourceSet, 'resources');
    return zip([
        ['META-INF/MANIFEST.MF', Buffer.from('Manifest-Version: 1.0\r\n\r\n')],
        ...filesUnder(resources).map(file => {
            const name = relative(resources, file);
            if (name !== 'META-INF/plugin.xml') return entry(name, file);
            return [name, Buffer.from(fs.readFileSync(file, 'utf8').replace('@VERSION@', version))];
        }),
        ...filesUnder(classes).map(file => entry(relative(classes, file), file)),
    ]);
}

const jar = jarOf(SOURCES, path.join(out, 'classes'));
// A content module with its own classloader: the IDE skips it where its dependencies are missing.
const rdClientJar = jarOf(RD_CLIENT_SOURCES, path.join(out, 'classes-rdclient'));

const { contributes, name } = require('../package.json');
const bundle = [
    ['package.json', Buffer.from(JSON.stringify({ name, version, contributes }, null, 2) + '\n')],
    ['language-configuration.json', Buffer.from(plainJson(path.join(ROOT, 'language-configuration.json')))],
    entry('syntaxes/scp.tmLanguage.json', path.join(ROOT, 'syntaxes', 'scp.tmLanguage.json')),
];

const dist = path.join(ROOT, 'dist');
const server = fs.readdirSync(dist).filter(file => file.startsWith('server.js'));

const top = 'scp-intellij';
const archive = [
    [`${top}/lib/scp.jar`, jar],
    [`${top}/lib/modules/org.sphereserver.scp.rdclient.jar`, rdClientJar],
    ...bundle.map(([file, content]) => [`${top}/bundles/scp/${file}`, content]),
    ...server.map(file => entry(`${top}/server/${file}`, path.join(dist, file))),
    entry(`${top}/LICENSE`, path.join(ROOT, 'LICENSE')),
];
const target = path.join(out, `${top}-${version}.zip`);
fs.writeFileSync(target, zip(archive));
for (const [file, content] of archive) console.log(`  ${file}  ${content.length} bytes`);
console.log(`Plugin: ${target}`);
