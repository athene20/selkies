/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * What the client puts on the wire while the session's own input method composes.
 * The page's IME reports a composing key as keyCode 229 and names no character, so
 * each key has to go out as the key at its physical position, and nothing the page's
 * IME composed may reach the session as well. The mode follows the session's
 * backend: on where the server reports Wayland, off on X11, and the page's URL
 * outranks both.
 *
 * Prints one PASS/FAIL line per check and exits non-zero if any failed.
 * @module
 */

import { Input, resolveServerIme, serverImeFromUrl } from '../../web/selkies-web-core/lib/input.ts';
import { type StandIn, bare, standIn } from './stand_in.ts';

/** An `Input` that records what it would send and how often it cleared the overlay. */
type AuditedInput = Input & { sent: string[]; cleared: number };

/** What a test key event overrides of the default composing report. */
interface KeyOver {
    key?: string;
    keyCode?: number;
    isComposing?: boolean;
    isTrusted?: boolean;
    repeat?: boolean;
    shiftKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    metaKey?: boolean;
    timeStamp?: number;
    caps?: boolean;
    altGraph?: boolean;
}

/** A key event and whether the page cancelled it. */
interface Recorded {
    event: KeyboardEvent;
    prevented: () => boolean;
}

const XK = { Shift_L: 65505, Shift_R: 65506, Control_L: 65507, Hangul: 65329, Return: 65293, BackSpace: 65288 };

// A page with no body yet, which no interface of the DOM describes.
Object.assign(globalThis, {
    window: globalThis,
    document: { body: null, activeElement: null, fullscreenElement: null },
});
Object.defineProperty(globalThis, 'navigator', {
    value: { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/151',
             userAgentData: { brands: [{ brand: 'Google Chrome' }] } } satisfies StandIn<Navigator>,
    configurable: true, writable: true,
});

let failed = 0;

/** Prints one check's line, comparing what came out with what should have. */
function check(label: string, got: unknown, want: unknown): void {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  [server-ime] ${label}  ${ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
}

/** An Input with the server IME mode as given and only what the key and composition handlers touch. */
function makeInput(serverIme = true): AuditedInput {
    const input = bare<AuditedInput>(Input);
    input.sent = [];
    input.send = (msg: string) => input.sent.push(msg);
    input._keyDownList = {};
    input._momentaryChordMods = new Set();
    input._momentaryChordModsTimer = null;
    input._altKeysymByCode = new Map();
    input._altGrArmed = false;
    input._altGrTimeout = null;
    input._chordKeySent = false;
    input.gamingMode = false;
    input.shortcutsEnabled = false;
    input._isSynth = false;
    input._pendingChord = null;
    input._lastTextInputCommit = null;
    input._assistTyped = '';
    input._serverImeReported = null;
    input._serverImeHangulAt = null;
    input._EVENT_MARKER = '_GUAC_KEYBOARD_HANDLED_BY_0';
    input._startKeyHeartbeat = () => {};
    input._stopKeyHeartbeat = () => {};
    input.cleared = 0;
    input._clearCompositionHostSoon = () => { input.cleared += 1; };
    input.setServerIme(serverIme);
    return input;
}

/** A key event as a browser whose IME is on reports it: keyCode 229, key `Process`. */
function ev(code: string, over: KeyOver = {}): Recorded {
    const { caps, altGraph, ...fields } = over;
    const state: Record<string, boolean> = {
        Shift: !!over.shiftKey, Control: !!over.ctrlKey, Alt: !!over.altKey, Meta: !!over.metaKey,
        CapsLock: !!caps, AltGraph: !!altGraph,
    };
    let prevented = false;
    const event: StandIn<KeyboardEvent> = {
        code, key: 'Process', keyCode: 229, location: 0, isComposing: false, isTrusted: true, repeat: false,
        shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, timeStamp: 0,
        target: standIn<Element>({ classList: { contains: () => false }, parentElement: null }),
        getModifierState: (name: string) => !!state[name],
        preventDefault() { prevented = true; }, stopPropagation() {},
        ...fields,
    };
    return { event: standIn<KeyboardEvent>(event), prevented: () => prevented };
}

/** Presses a key. */
function down(input: AuditedInput, code: string, over: KeyOver = {}): void {
    input._handleKeyDown(ev(code, over).event);
}

/** Releases a key. */
function up(input: AuditedInput, code: string, over: KeyOver = {}): void {
    input._handleKeyUp(ev(code, over).event);
}

/** Presses and releases a key, returning the wire. */
function tap(input: AuditedInput, code: string, over: KeyOver = {}): string[] {
    down(input, code, over);
    up(input, code, over);
    return input.sent;
}

/** A composition or text event carrying `data`. */
function compose(data: string): CompositionEvent {
    return standIn<CompositionEvent>({ data });
}

check('a composing key goes out as the key at its position', tap(makeInput(), 'KeyG'), ['kd,103', 'ku,103']);
{
    const { event, prevented } = ev('KeyG');
    makeInput()._handleKeyDown(event);
    check('the page does not act on the key', prevented(), true);
}
check('a key the IME left alone is sent by position too', tap(makeInput(), 'KeyG', { key: 'ㅎ', keyCode: 71 }), ['kd,103', 'ku,103']);

{
    const input = makeInput();
    down(input, 'ShiftLeft', { shiftKey: true });
    down(input, 'KeyR', { shiftKey: true });
    up(input, 'KeyR', { shiftKey: true });
    up(input, 'ShiftLeft');
    check('a shifted letter is its own keysym under a held Shift', input.sent, [`kd,${XK.Shift_L}`, 'kd,82', 'ku,82', `ku,${XK.Shift_L}`]);
}
check('the right Shift is held as itself', tap(makeInput(), 'ShiftRight', { shiftKey: true }), [`kd,${XK.Shift_R}`, `ku,${XK.Shift_R}`]);
check('a shifted digit is the symbol above it', tap(makeInput(), 'Digit1', { shiftKey: true }), ['kd,33', 'ku,33']);
check('shifted punctuation is the symbol above it', tap(makeInput(), 'Quote', { shiftKey: true }), ['kd,34', 'ku,34']);
check('an unshifted digit is the digit', tap(makeInput(), 'Digit1'), ['kd,49', 'ku,49']);
check('CapsLock raises a letter', tap(makeInput(), 'KeyA', { caps: true }), ['kd,65', 'ku,65']);
check('Shift under CapsLock lowers a letter', tap(makeInput(), 'KeyA', { caps: true, shiftKey: true }), ['kd,97', 'ku,97']);
check('Enter is Return', tap(makeInput(), 'Enter'), [`kd,${XK.Return}`, `ku,${XK.Return}`]);
check('Backspace is BackSpace', tap(makeInput(), 'Backspace'), [`kd,${XK.BackSpace}`, `ku,${XK.BackSpace}`]);
check('Space is a space', tap(makeInput(), 'Space'), ['kd,32', 'ku,32']);

{
    const input = makeInput();
    down(input, 'KeyG');
    down(input, 'KeyG', { repeat: true });
    up(input, 'KeyG');
    check('an autorepeat presses nothing more', input.sent, ['kd,103', 'ku,103']);
}

{
    const input = makeInput();
    down(input, 'Space', { timeStamp: 1000 });
    down(input, 'Space', { key: ' ', keyCode: 32, timeStamp: 1002 });
    up(input, 'Space', { key: ' ', keyCode: 32, timeStamp: 1040 });
    check('the key an IME replays after ending its composition goes out once', input.sent, ['kd,32', 'ku,32']);
}
{
    const input = makeInput();
    down(input, 'Period', { timeStamp: 1000 });
    up(input, 'Period', { timeStamp: 1001 });
    down(input, 'Period', { key: '.', keyCode: 190, timeStamp: 1003 });
    up(input, 'Period', { key: '.', keyCode: 190, timeStamp: 1030 });
    check('a replay behind the key-up goes out once', input.sent, ['kd,46', 'ku,46']);
}
{
    const input = makeInput();
    down(input, 'Space', { timeStamp: 1000 });
    up(input, 'Space', { timeStamp: 1020 });
    down(input, 'Space', { timeStamp: 1060 });
    up(input, 'Space', { timeStamp: 1080 });
    check('two quick presses the IME reports are two presses', input.sent, ['kd,32', 'ku,32', 'kd,32', 'ku,32']);
}
{
    const input = makeInput();
    down(input, 'Space', { timeStamp: 1000 });
    up(input, 'Space', { timeStamp: 1020 });
    down(input, 'Space', { key: ' ', keyCode: 32, timeStamp: 1500 });
    up(input, 'Space', { key: ' ', keyCode: 32, timeStamp: 1520 });
    check('a later press of the same key is a press', input.sent, ['kd,32', 'ku,32', 'kd,32', 'ku,32']);
}

const TOGGLE = [`kd,${XK.Hangul}`, `ku,${XK.Hangul}`];
check('a right Alt the page IME reports as composing toggles', tap(makeInput(), 'AltRight'), TOGGLE);
{
    const input = makeInput();
    down(input, 'AltRight', { timeStamp: 1000 });
    up(input, 'AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1040 });
    check('a Hangul key that names itself only on release toggles once', input.sent, TOGGLE);
}
{
    const input = makeInput();
    up(input, 'AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1040 });
    check('a Hangul key the IME reports only on release toggles', input.sent, TOGGLE);
}
{
    const input = makeInput();
    down(input, 'AltRight', { timeStamp: 1000 });
    down(input, 'AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1002 });
    up(input, 'AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1040 });
    check('a Hangul key reported twice toggles once', input.sent, TOGGLE);
}
{
    // Whale on Windows, a syllable composing: the release comes as Process and again as HangulMode.
    const input = makeInput();
    down(input, 'AltRight', { isComposing: true, timeStamp: 1000 });
    up(input, 'AltRight', { timeStamp: 1072 });
    up(input, 'AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1075 });
    check('a Hangul key released as Process and again by name toggles once', input.sent, TOGGLE);
    up(input, 'AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 4000 });
    check('the press after it, reported only on release, toggles', input.sent, [...TOGGLE, ...TOGGLE]);
}
{
    const input = makeInput();
    tap(input, 'AltRight', { timeStamp: 1000 });
    tap(input, 'AltRight', { timeStamp: 2000 });
    check('each press of the Hangul key toggles', input.sent, [...TOGGLE, ...TOGGLE]);
}
{
    const input = makeInput();
    down(input, 'AltRight', { timeStamp: 1000 });
    down(input, 'AltRight', { timeStamp: 5000 });
    check('a press whose release was lost does not swallow the next one', input.sent, [...TOGGLE, ...TOGGLE]);
}
{
    const plain: KeyOver = { key: 'Alt', keyCode: 18, altKey: true };
    check('a right Alt that is Alt stays Alt', tap(makeInput(), 'AltRight', plain), tap(makeInput(false), 'AltRight', plain));
}
check('the Hangul key is known by its Windows key code', tap(makeInput(), 'AltRight', { key: 'Process', keyCode: 21 }), TOGGLE);
check('a Hangul key reported with Alt held toggles', tap(makeInput(), 'AltRight', { key: 'HangulMode', keyCode: 21, altKey: true }), TOGGLE);
check('a Hangul key reported as AltGraph toggles', tap(makeInput(), 'AltRight', { key: 'HangulMode', keyCode: 21, altGraph: true }), TOGGLE);
check('the Hangul key toggles the session input method', tap(makeInput(), 'Lang1', { key: 'HangulMode' }), TOGGLE);
check('a Hangul key reported on the right Alt toggles it', tap(makeInput(), 'AltRight', { key: 'HangulMode' }), TOGGLE);
{
    const input = makeInput();
    down(input, 'ShiftLeft', { shiftKey: true });
    down(input, 'Space', { shiftKey: true });
    up(input, 'Space', { shiftKey: true });
    up(input, 'ShiftLeft');
    check('Shift+Space toggles it with Shift let go first and left up', input.sent,
        [`kd,${XK.Shift_L}`, `ku,${XK.Shift_L}`, ...TOGGLE]);
}
{
    const input = makeInput();
    down(input, 'ShiftLeft', { shiftKey: true });
    down(input, 'Space', { shiftKey: true });
    down(input, 'Space', { shiftKey: true, repeat: true });
    check('a held toggle toggles once', input.sent.filter((m) => m === `kd,${XK.Hangul}`).length, 1);
}

{
    const input = makeInput();
    input._compositionStart(compose(''));
    input._compositionUpdate(compose('ㅎ'));
    input._compositionUpdate(compose('하'));
    input._compositionEnd(compose('하'));
    input._handleTextInput(standIn<InputEvent>({ data: '하' }));
    check('nothing the page IME composed reaches the wire', input.sent, []);
    check('the page IME is not tracked as composing', input.isComposing, false);
    check('what the page IME left in the field is cleared', input.cleared > 0, true);
}
{
    const input = makeInput();
    input._compositionStart(compose(''));
    input._compositionUpdate(compose('ㅎ'));
    down(input, 'KeyC', { ctrlKey: true, isComposing: true, key: 'c', keyCode: 67 });
    input._compositionEnd(compose('ㅎ'));
    check('a shortcut under the page IME is not held back for its commit', input._pendingChord, null);
    check('that shortcut goes out at once with Control', input.sent.includes(`kd,${XK.Control_L}`) && input.sent.includes('kd,99'), true);
}

{
    const on = makeInput();
    const off = makeInput(false);
    tap(on, 'KeyC', { ctrlKey: true });
    tap(off, 'KeyC', { ctrlKey: true });
    check('a shortcut chord goes out as it does without the mode', on.sent, off.sent);
    check('that chord carries Control', on.sent.includes(`kd,${XK.Control_L}`), true);
}
check('AltGr is left to the layout path', tap(makeInput(), 'KeyQ', { altGraph: true, keyCode: 81, key: '@' }), tap(makeInput(false), 'KeyQ', { altGraph: true, keyCode: 81, key: '@' }));

check('a soft keyboard names no position and is left alone', tap(makeInput(), '', { key: 'Unidentified' }), []);
{
    const synthetic = tap(makeInput(), 'KeyG', { isTrusted: false, key: 'g', keyCode: 71 });
    const plain = tap(makeInput(false), 'KeyG', { isTrusted: false, key: 'g', keyCode: 71 });
    check('a constructed event keeps the path it has without the mode', synthetic, plain);
}

check('without the mode a composing key sends nothing', tap(makeInput(false), 'KeyG'), []);
{
    const input = makeInput(false);
    input._compositionStart(compose(''));
    input._compositionUpdate(compose('ㅎ'));
    check('without the mode the preedit is streamed', input.sent.length > 0, true);
}
{
    const input = makeInput();
    input.setServerIme(false);
    check('turning the mode off restores the plain path', tap(input, 'KeyG', { key: 'g', keyCode: 71 }), tap(makeInput(false), 'KeyG', { key: 'g', keyCode: 71 }));
}

check('a Wayland session turns the mode on', resolveServerIme(null, true), true);
check('an X11 session leaves it off', resolveServerIme(null, false), false);
check('the URL turns it off on Wayland', resolveServerIme(false, true), false);
check('the URL turns it on on X11', resolveServerIme(true, false), true);
check('the URL turns the mode on', serverImeFromUrl('?server_ime=1'), true);
check('the URL turns the mode on by name', serverImeFromUrl('?server_ime=TRUE'), true);
check('the URL turns the mode off', serverImeFromUrl('?a=b&server_ime=false'), false);
check('a URL that does not say leaves it to the session', serverImeFromUrl('?a=b'), null);

process.exit(failed ? 1 : 0);
