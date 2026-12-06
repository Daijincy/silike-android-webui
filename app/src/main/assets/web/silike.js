// SPDX-License-Identifier: Apache-2.0
import {prepareSystem, imageStorage, storedSystem} from './preparation.js';
import {iconBlob} from './icons.js';
import {Home} from './home.js';
import {captureState, catalog, commitState, readState, restoreState} from './storage.js';

const $ = selector => document.querySelector(selector);
const screen = $('#screen');
const context = screen.getContext('2d', {alpha: false});
const launcher = $('#launcher');
const file = $('#ipa');
const installed = $('#installed');
const empty = $('#empty');
const leave = $('#leave');
const status = $('#status');
const preparation = $('#preparation');
const preparationStage = $('#preparation-stage');
const meter = $('#preparation-meter');
const meterText = $('#preparation-bytes');
const retry = $('#prepare-retry');
const startButton = $('#prepare-start');
// Framed by the site's home page (silike.app): a first visit waits for a tap before it downloads the system.
const embedded = new URLSearchParams(location.search).has('embed');
let downloading = false;
const alertBox = $('#alert');
const fingers = new Map();
const chinese = (navigator.language ?? '').toLowerCase().startsWith('zh');
const text = (english, translated) => chinese ? translated : english;
let pending = [];
let active = null;
let busy = true;

const timings = new URLSearchParams(location.search).get('timing') === '1'
    ? {page: {script: performance.timeOrigin + performance.now()}, completed: []} : null;
if (timings) window.silikeTiming = timings;
const stamp = () => performance.timeOrigin + performance.now();

let system, standby, statusTimer;

/** What the page has to say, in the capsule under the status bar: for a while, or until it is replaced. */
/** What needs no capsule (the icons show it): for assistive technology and the checks only. */
function note(message) {
    clearTimeout(statusTimer);
    status.classList.remove('shown');
    status.textContent = message;
}

function say(message, {stay = false, long = false} = {}) {
    clearTimeout(statusTimer);
    status.textContent = message;
    status.classList.toggle('shown', Boolean(message));
    if (message && !stay) statusTimer = setTimeout(() => status.classList.remove('shown'), long ? 6000 : 2600);
}

empty.textContent = text('Drop an IPA here, or tap Install.', '把 IPA 拖到这里，或者轻点“安装”。');
const home = new Home({
    launcher, list: installed, empty, screen,
    behind: $('#home-behind'), glass: $('#home-glass'), front: $('#home-front'),
    layers: $('#home-layers'), dim: $('#home-dim'),
    card: $('#card'), cardIcon: $('#card-icon'), cardFill: $('#card-fill'),
}, {
    launch: id => void operation('launch', id),
    remove: id => askRemove(id),
    add: () => { if (!busy) file.click(); },
});

if (timings) window.silikeHome = home; // for the checks, as the timings are

/** The boot screen is there from the first paint. A start that downloads nothing shows only its mark, as a
 *  phone shows its logo; the stages and the meter are for a visit that downloads. */
function showPreparation({phase, received, total}) {
    if (phase === 'verify' || phase === 'download') downloading = true;
    if (!downloading) return;
    preparation.classList.remove('idle');
    startButton.hidden = true;
    retry.hidden = true;
    preparationStage.textContent = {
        verify: text('Checking saved download', '正在检查已下载的部分'),
        download: text('Downloading system', '正在下载系统'),
        store: text('Saving system', '正在保存系统'),
        retry: text('Connection interrupted. Retrying…', '连接中断，正在重试…'),
        compile: text('Compiling runtime', '正在编译运行时'),
        warm: text('Starting runtime workers', '正在启动运行时'),
    }[phase];
    const showBytes = total > 0;
    meter.hidden = meterText.hidden = !showBytes;
    if (showBytes) {
        meter.max = total;
        meter.value = received;
        meterText.textContent = `${received.toLocaleString()} / ${total.toLocaleString()} bytes`;
    }
}

function preparationError(error) {
    console.error(error);
    busy = true;
    file.disabled = true;
    launcher.hidden = true;
    preparation.hidden = false;
    meter.hidden = meterText.hidden = true;
    preparationStage.textContent = error.name === 'QuotaExceededError'
        ? text('Private storage is full. Free some browser storage and retry.', '浏览器存储空间已满。请清理一些空间后重试。')
        : error.message;
    retry.hidden = false;
}

async function warmRuntime() {
    const run = {serial: 0, stderr: [], snapshot: null, exited: false, warm: timings ? {} : null};
    const icons = new Map();
    let complete, prepared, failInstantiation;
    run.done = new Promise(resolve => { complete = resolve; });
    const waiting = new Promise(resolve => { prepared = resolve; });
    const failed = new Promise((_, reject) => { failInstantiation = reject; });
    const stopped = code => {
        run.exited = true;
        run.imageWorker?.terminate();
        if (run.marks) run.marks.runtimeExit = stamp();
        prepared();
        complete(code);
    };
    function filesystem(operation) {
        try {
            operation(run.module.FS);
            return 1;
        } catch (error) {
            run.error = error;
            return 0;
        }
    }
    if (run.warm) run.warm.start = stamp();
    const options = {
        noInitialRun: true,
        mainScriptUrlOrBlob: system.scriptURL,
        neoImageWorkerURL: system.workerURL,
        neoImageStorage: imageStorage,
        neoImageName: system.imageName,
        neoImageWorker: worker => { run.imageWorker = worker; },
        instantiateWasm(imports, ready) {
            WebAssembly.instantiate(system.module, imports).then(instance => ready(instance, system.module))
                .catch(failInstantiation);
            return {};
        },
        silikePrepared: prepared,
        silikeRestore: () => filesystem(fs => restoreState(fs, run.state.entries)),
        silikeIcon: (id, path) => icons.set(id, path),
        // While an app is installed: its icon's guest path once its bundle has it, then how far it is unpacked.
        silikeIdentified: path => {
            try {
                iconBlob(run.module.FS.readFile(`/guest${path}`)).then(blob => home.installIcon(blob),
                    error => console.warn('Could not render the installing app icon.', error));
            } catch (error) {
                console.warn('Could not read the installing app icon.', error);
            }
        },
        silikeUnpacked: fraction => home.installProgress('installing', fraction),
        silikeCapture: () => filesystem(fs => { run.snapshot = captureState(fs, icons); }),
        print: text => console.log(text),
        printErr: text => { run.stderr.push(text); console.error(text); },
        onExit: stopped,
        onAbort: reason => { run.error = new Error(`Runtime stopped. ${reason}`); stopped(125); },
    };
    if (timings) options.silikeMark = (name, at) => { (run.marks ?? run.warm)[name] = at; };
    run.module = await Promise.race([system.create(options), failed]);
    if (run.warm) run.warm.instance = stamp();
    run.module.callMain(timings ? ['--timing', system.imageURL] : [system.imageURL]);
    await waiting;
    if (run.exited) throw run.error ?? new Error(run.stderr.at(-1) || 'The prepared system could not be opened.');
    if (run.warm) run.warm.ready = stamp();
    return run;
}

function nextRuntime() {
    return standby ??= warmRuntime().then(run => ({run}), error => ({error}));
}

async function readyRuntime() {
    const {run, error} = await nextRuntime();
    if (error) throw error;
    return run;
}

function showApps(state) {
    const apps = catalog(state).map(app => ({id: app.id, name: app.name, icon: app.icon ? iconBlob(app.icon) : null}));
    home.update(apps);
}

/** Whether the foot of a frame, where the home indicator is, is dark: then the indicator is light. */
function darkFoot(rgba, width, height) {
    const y = Math.max(0, height - Math.round(height * 0.012) - 1);
    let sum = 0, count = 0;
    for (let x = Math.round(width * 0.3); x < width * 0.7; x += 4, ++count) {
        const at = (y * width + x) * 4;
        sum += 0.2126 * rgba[at] + 0.7152 * rgba[at + 1] + 0.0722 * rgba[at + 2];
    }
    return count > 0 && sum / count < 128;
}

function paint(run) {
    if (active !== run || run.exited) return;
    const mod = run.module;
    while (pending.length && mod._silike_touch(...pending[0])) pending.shift();
    const address = mod._silike_frame();
    const buffer = mod.wasmMemory.buffer;
    const [serial, width, height, pixels] = new Uint32Array(buffer, address, 4);
    if (serial && serial !== run.serial) {
        if (screen.width !== width || screen.height !== height) {
            screen.width = width;
            screen.height = height;
        }
        const rgba = new Uint8ClampedArray(buffer, pixels, width * height * 4).slice();
        context.putImageData(new ImageData(rgba, width, height), 0, 0);
        leave.classList.toggle('light', darkFoot(rgba, width, height));
        if (!run.serial) {
            screen.hidden = false;
            if (run.marks) run.marks.canvas = stamp();
        }
        run.serial = serial;
        screen.dataset.frame = serial;
    }
    requestAnimationFrame(() => paint(run));
}

const COMMANDS = {install: 1, launch: 2, uninstall: 3};

/** The IPA's bytes, read in pieces so that the icon's pie can show how far loading is. */
async function readIpa(blob) {
    const bytes = new Uint8Array(blob.size);
    const reader = blob.stream().getReader();
    home.installProgress('loading', 0);
    for (let offset = 0; ;) {
        const {value, done} = await reader.read();
        if (done) break;
        bytes.set(value, offset);
        offset += value.length;
        home.installProgress('loading', blob.size ? offset / blob.size : 1);
    }
    return bytes;
}

async function runGuest(command, argument, state, marks) {
    const ipa = command === 'install' ? await readIpa(argument) : null;
    const run = await readyRuntime();
    if (ipa) run.module.FS.writeFile('/input.ipa', ipa);
    else run.module.FS.writeFile('/bundle', argument);
    run.state = state;
    run.marks = marks;
    standby = null;
    active = run;
    if (marks) marks.start = stamp();
    if (ipa) home.installProgress('installing', 0);
    run.module._silike_start(COMMANDS[command]);
    if (command === 'launch') paint(run);
    const code = await run.done;
    nextRuntime(); // overlap the next mount and worker pool with committing this operation
    if (run.error) throw run.error;
    if (code !== 0) throw new Error(`Runtime exited (${code}). ${run.stderr.at(-1) ?? ''}`);
    if (!run.snapshot) throw new Error('The runtime did not return the app data.');
    return run.snapshot;
}

function setButtons(disabled) {
    for (const button of installed.querySelectorAll('button')) button.disabled = disabled;
}

async function operation(command, argument) {
    if (busy || !argument) return;
    const marks = timings ? {command, click: stamp()} : null;
    busy = true;
    home.locked = true;
    if (command === 'launch') delete screen.dataset.frame;
    file.disabled = true;
    setButtons(true);
    if (command === 'launch') {
        say('');
        leave.hidden = false;
        // The app starts while its card grows; when the card is the whole display, home is behind it, hidden.
        home.openApp(argument).then(() => { if (home.held) launcher.hidden = true; });
    } else if (command === 'install') {
        home.installing(true);
        note(text('Installing…', '正在安装…'));
    } else {
        home.removing(argument);
        note(text('Removing…', '正在移除…'));
    }
    try {
        await navigator.locks.request('silike-storage', {ifAvailable: true}, async lock => {
            if (!lock) throw new Error(text('silike is busy in another tab.', 'silike 正在另一个标签页中使用。'));
            if (marks) marks.stateReadStart = stamp();
            const state = await readState();
            if (marks) marks.stateReadEnd = stamp();
            const snapshot = await runGuest(command, argument, state, marks);
            if (command !== 'launch') note(text('Saving…', '正在保存…'));
            if (marks) marks.commitStart = stamp();
            await commitState(snapshot);
            if (marks) marks.commitEnd = stamp();
            showApps(await readState());
        });
        note(chinese ? {install: 'App 已安装。', launch: 'App 已关闭。', uninstall: 'App 已移除。'}[command]
            : {install: 'App installed.', launch: 'App closed.', uninstall: 'App removed.'}[command]);
    } catch (error) {
        if (marks) marks.error = String(error);
        console.error(error);
        say(error.message, {long: true});
    } finally {
        active = null;
        pending = [];
        fingers.clear();
        if (command === 'launch') {
            launcher.hidden = false;
            await home.closeApp();
        }
        screen.hidden = leave.hidden = true;
        leave.disabled = false;
        home.installing(false);
        if (command === 'uninstall') showApps(await readState().catch(() => ({entries: [], icons: []})));
        try {
            await readyRuntime();
            launcher.hidden = false;
            file.disabled = false;
            setButtons(false);
            home.locked = false;
            if (command === 'launch') installed.querySelector(`.app[data-bundle="${CSS.escape(argument)}"]`)?.focus({preventScroll: true, focusVisible: false});
            busy = false;
        } catch (error) {
            if (marks) marks.error ??= String(error);
            preparationError(error);
        }
        if (marks) {
            marks.done = stamp();
            timings.completed.push(marks);
        }
    }
}

/** Asks before an app is removed, as iOS does. */
function askRemove(id) {
    if (busy) return;
    const name = installed.querySelector(`.app[data-bundle="${CSS.escape(id)}"] .app-name`)?.textContent ?? id;
    $('#alert-title').textContent = text(`Remove “${name}”?`, `移除“${name}”？`);
    $('#alert-text').textContent = text('Removing this app also deletes its data.', '移除此 App 将同时删除其数据。');
    $('#alert-cancel').textContent = text('Cancel', '取消');
    $('#alert-confirm').textContent = text('Delete App', '删除 App');
    alertBox.hidden = false;
    alertBox.dataset.bundle = id;
    $('#alert-cancel').focus();
}
function answerRemove(remove) {
    if (alertBox.hidden) return;
    alertBox.hidden = true;
    if (remove) void operation('uninstall', alertBox.dataset.bundle);
}
$('#alert-cancel').addEventListener('click', () => answerRemove(false));
$('#alert-confirm').addEventListener('click', () => answerRemove(true));
alertBox.addEventListener('pointerdown', event => { if (event.target === alertBox) answerRemove(false); });

file.addEventListener('change', () => {
    const ipa = file.files[0];
    file.value = '';
    void operation('install', ipa);
});
function leaveApp() {
    if (leave.hidden || leave.disabled || !active?.module || active.exited) return;
    if (active.marks) active.marks.leave = stamp();
    leave.disabled = true;
    active.module._silike_quit();
    // The app shrinks back into its icon now, showing what it showed last; its data is saved meanwhile.
    launcher.hidden = false;
    void home.closeApp();
}
leave.addEventListener('click', leaveApp);
document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
        if (!alertBox.hidden) answerRemove(false);
        else if (!leave.hidden) leaveApp();
        else home.cancel();
    } else if (!active && alertBox.hidden && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
        && !event.target.closest?.('input, textarea')) {
        home.page(event.key === 'ArrowLeft' ? -1 : 1);
    }
});
for (const eventName of ['dragover', 'drop']) document.addEventListener(eventName, event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    if (eventName === 'drop') void operation('install', event.dataTransfer.files[0]);
});

function pointer(event, type) {
    if (!active?.module || active.exited || leave.disabled) return;
    let finger = fingers.get(event.pointerId);
    if (type === 1) {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        const inUse = new Set(fingers.values());
        finger = Array.from({length: 10}, (_, i) => i).find(i => !inUse.has(i));
        if (finger === undefined) return;
        fingers.set(event.pointerId, finger);
        screen.setPointerCapture(event.pointerId);
    } else if (finger === undefined) {
        return;
    }
    // The picture is contained in the canvas's box: on a display of other proportions there are bars beside it.
    const rect = screen.getBoundingClientRect();
    const scale = Math.min(rect.width / screen.width, rect.height / screen.height);
    const left = rect.left + (rect.width - screen.width * scale) / 2, top = rect.top + (rect.height - screen.height * scale) / 2;
    const x = (event.clientX - left) / scale;
    const y = (event.clientY - top) / scale;
    if (type === 2 && pending.at(-1)?.[0] === type && pending.at(-1)[1] === finger) pending.pop();
    pending.push([type, finger, x, y]);
    if (type >= 3) fingers.delete(event.pointerId);
}
for (const [name, type] of [['pointerdown', 1], ['pointermove', 2], ['pointerup', 3], ['pointercancel', 4], ['lostpointercapture', 4]]) {
    screen.addEventListener(name, event => pointer(event, type));
}

/** An embedded first visit: the boot screen says what starting costs and waits for a tap. */
function waitForStart(transferBytes) {
    preparation.classList.add('idle');
    const megabytes = Math.max(1, Math.round(transferBytes / 1e6));
    preparationStage.textContent = text(`The first start downloads about ${megabytes} MB`, `首次启动需下载约 ${megabytes} MB`);
    startButton.textContent = text('Start', '启动');
    startButton.hidden = false;
    return new Promise(resolve => startButton.addEventListener('click', () => {
        downloading = true;
        startButton.hidden = true;
        preparation.classList.remove('idle');
        preparationStage.textContent = text('Checking saved download', '正在检查已下载的部分');
        resolve();
    }, {once: true}));
}

/** Home appears under the boot screen, which fades away. */
function revealHome() {
    preparation.classList.add('leaving');
    const done = () => { preparation.hidden = true; preparation.classList.remove('leaving'); };
    preparation.addEventListener('transitionend', done, {once: true});
    setTimeout(done, 600); // reduced motion or a background tab: no transition event
}

async function prepareHome() {
    retry.hidden = true;
    try {
        if (!crossOriginIsolated) throw new Error('silike requires a cross-origin isolated page.');
        standby = null;
        if (system) {
            URL.revokeObjectURL(system.scriptURL);
            URL.revokeObjectURL(system.workerURL);
        }
        if (embedded && !downloading) {
            const {stored, transferBytes} = await storedSystem();
            if (!stored) await waitForStart(transferBytes);
        }
        system = await prepareSystem(showPreparation, timings?.page);
        showPreparation({phase: 'warm'});
        const [runtime, state] = await Promise.all([readyRuntime(), readState()]);
        launcher.hidden = false;
        showApps(state);
        revealHome();
        if (system.persisted === false) say(text('This browser may clear offline storage when space runs low.', '空间不足时，浏览器可能会清除离线存储。'), {long: true});
        else say('');
        file.disabled = false;
        home.locked = false;
        busy = false;
        if (timings) Object.assign(timings.page, {warm: runtime.warm, ready: stamp()});
        // The shell's worker (sw.js) lets a page added to a home screen open offline; registered once Home is
        // ready so its own downloads never compete with preparation. Timed runs leave it out.
        if (!timings && 'serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
        if (!timings) void installSamples().catch(error => console.error(error));
    } catch (error) {
        preparationError(error);
    }
}

/** The samples a site lists in samples.json, installed one by one on the first visit that reaches Home with no
 *  apps; once tried, never again, so an app the user removes stays removed. A site without the list has none. */
async function installSamples() {
    const key = 'silike.samples';
    if (localStorage.getItem(key) || catalog(await readState()).length) return;
    const response = await fetch('./samples.json', {cache: 'no-cache'}).catch(() => null);
    if (!response?.ok) return;
    const urls = await response.json().catch(() => []);
    localStorage.setItem(key, '1');
    for (const url of urls) {
        const ipa = await fetch(url).then(answer => answer.ok ? answer.blob() : null).catch(() => null);
        if (ipa) await operation('install', ipa);
    }
}

retry.addEventListener('click', () => void prepareHome());
home.locked = true;
await prepareHome();
