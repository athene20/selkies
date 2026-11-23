/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

// What the client puts on the wire while the session's own input method composes.
// The page's IME reports a composing key as keyCode 229 and names no character, so
// each key has to go out as the key at its physical position, and nothing the page's
// IME composed may reach the session as well.
//
// Prints one PASS/FAIL line per check and exits non-zero if any failed.

import { Input, resolveServerIme, serverImeFromUrl } from '../../addons/selkies-web-core/lib/input.js';

globalThis.window = globalThis;
globalThis.document = { body: null, activeElement: null, fullscreenElement: null };
Object.defineProperty(globalThis, 'navigator', {
    value: { platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/151', userAgentData: { brands: [{ brand: 'Google Chrome' }] } },
    configurable: true, writable: true,
});

const XK = { Shift_L: 65505, Shift_R: 65506, Control_L: 65507, Hangul: 65329, Return: 65293, BackSpace: 65288 };

let failed = 0;

function check(label, got, want) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) failed++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  [server-ime] ${label}  ${ok ? '' : `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`}`);
}

/** An Input with the server IME mode as given, capturing what it would send. */
function makeInput(serverIme = true) {
    const input = Object.create(Input.prototype);
    Object.assign(input, {
        sent: [], _keyDownList: {}, _momentaryChordMods: new Set(), _altKeysymByCode: new Map(),
        _chordKeySent: false, _altGrArmed: false, gamingMode: false, shortcutsEnabled: false,
        isComposing: false, compositionString: '', _pendingChord: null, _lastTextInputCommit: null,
        _keyHeartbeatTimer: null, _assistTyped: '',
    });
    input.send = (msg) => input.sent.push(msg);
    input._guac_markEvent = () => true;
    input._targetHasClass = () => false;
    input._startKeyHeartbeat = () => {};
    input._stopKeyHeartbeat = () => {};
    input.cleared = 0;
    input._clearCompositionHostSoon = () => { input.cleared += 1; };
    input.setServerIme(serverIme);
    return input;
}

/** A key event as a browser whose IME is on reports it: keyCode 229, key `Process`. */
function ev(code, over = {}) {
    const flags = { Shift: !!over.shiftKey, Control: !!over.ctrlKey, Alt: !!over.altKey, Meta: !!over.metaKey, CapsLock: !!over.caps, AltGraph: !!over.altGraph };
    return {
        code, key: 'Process', keyCode: 229, isComposing: false, isTrusted: true, repeat: false,
        shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, target: {}, timeStamp: 0,
        preventDefault() { this.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() {},
        getModifierState: (m) => !!flags[m],
        ...over,
    };
}

/** Presses and releases a key, returning the wire. */
function tap(input, code, over = {}) {
    input._handleKeyDown(ev(code, over));
    input._handleKeyUp(ev(code, over));
    return input.sent;
}

check('a composing key goes out as the key at its position', tap(makeInput(), 'KeyG'), ['kd,103', 'ku,103']);
{
    const e = ev('KeyG');
    makeInput()._handleKeyDown(e);
    check('the page does not act on the key', e.prevented, true);
}
check('a key the IME left alone is sent by position too', tap(makeInput(), 'KeyG', { key: 'ㅎ', keyCode: 71 }), ['kd,103', 'ku,103']);

{
    const input = makeInput();
    input._handleKeyDown(ev('ShiftLeft', { shiftKey: true }));
    input._handleKeyDown(ev('KeyR', { shiftKey: true }));
    input._handleKeyUp(ev('KeyR', { shiftKey: true }));
    input._handleKeyUp(ev('ShiftLeft'));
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
    input._handleKeyDown(ev('KeyG'));
    input._handleKeyDown(ev('KeyG', { repeat: true }));
    input._handleKeyUp(ev('KeyG'));
    check('an autorepeat presses nothing more', input.sent, ['kd,103', 'ku,103']);
}

{
    const input = makeInput();
    input._handleKeyDown(ev('Space', { timeStamp: 1000 }));
    input._handleKeyDown(ev('Space', { key: ' ', keyCode: 32, timeStamp: 1002 }));
    input._handleKeyUp(ev('Space', { key: ' ', keyCode: 32, timeStamp: 1040 }));
    check('the key an IME replays after ending its composition goes out once', input.sent, ['kd,32', 'ku,32']);
}
{
    const input = makeInput();
    input._handleKeyDown(ev('Period', { timeStamp: 1000 }));
    input._handleKeyUp(ev('Period', { timeStamp: 1001 }));
    input._handleKeyDown(ev('Period', { key: '.', keyCode: 190, timeStamp: 1003 }));
    input._handleKeyUp(ev('Period', { key: '.', keyCode: 190, timeStamp: 1030 }));
    check('a replay behind the key-up goes out once', input.sent, ['kd,46', 'ku,46']);
}
{
    const input = makeInput();
    input._handleKeyDown(ev('Space', { timeStamp: 1000 }));
    input._handleKeyUp(ev('Space', { timeStamp: 1020 }));
    input._handleKeyDown(ev('Space', { timeStamp: 1060 }));
    input._handleKeyUp(ev('Space', { timeStamp: 1080 }));
    check('two quick presses the IME reports are two presses', input.sent, ['kd,32', 'ku,32', 'kd,32', 'ku,32']);
}
{
    const input = makeInput();
    input._handleKeyDown(ev('Space', { timeStamp: 1000 }));
    input._handleKeyUp(ev('Space', { timeStamp: 1020 }));
    input._handleKeyDown(ev('Space', { key: ' ', keyCode: 32, timeStamp: 1500 }));
    input._handleKeyUp(ev('Space', { key: ' ', keyCode: 32, timeStamp: 1520 }));
    check('a later press of the same key is a press', input.sent, ['kd,32', 'ku,32', 'kd,32', 'ku,32']);
}

const TOGGLE = [`kd,${XK.Hangul}`, `ku,${XK.Hangul}`];
check('a right Alt the page IME reports as composing toggles', tap(makeInput(), 'AltRight'), TOGGLE);
{
    const input = makeInput();
    input._handleKeyDown(ev('AltRight', { timeStamp: 1000 }));
    input._handleKeyUp(ev('AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1040 }));
    check('a Hangul key that names itself only on release toggles once', input.sent, TOGGLE);
}
{
    const input = makeInput();
    input._handleKeyUp(ev('AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1040 }));
    check('a Hangul key the IME reports only on release toggles', input.sent, TOGGLE);
}
{
    const input = makeInput();
    input._handleKeyDown(ev('AltRight', { timeStamp: 1000 }));
    input._handleKeyDown(ev('AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1002 }));
    input._handleKeyUp(ev('AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1040 }));
    check('a Hangul key reported twice toggles once', input.sent, TOGGLE);
}
{
    // Whale on Windows, a syllable composing: the release comes as Process and again as HangulMode.
    const input = makeInput();
    input._handleKeyDown(ev('AltRight', { isComposing: true, timeStamp: 1000 }));
    input._handleKeyUp(ev('AltRight', { timeStamp: 1072 }));
    input._handleKeyUp(ev('AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 1075 }));
    check('a Hangul key released as Process and again by name toggles once', input.sent, TOGGLE);
    input._handleKeyUp(ev('AltRight', { key: 'HangulMode', keyCode: 21, timeStamp: 4000 }));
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
    input._handleKeyDown(ev('AltRight', { timeStamp: 1000 }));
    input._handleKeyDown(ev('AltRight', { timeStamp: 5000 }));
    check('a press whose release was lost does not swallow the next one', input.sent, [...TOGGLE, ...TOGGLE]);
}
{
    const plain = { key: 'Alt', keyCode: 18, altKey: true };
    check('a right Alt that is Alt stays Alt', tap(makeInput(), 'AltRight', plain), tap(makeInput(false), 'AltRight', plain));
}
check('the Hangul key is known by its Windows key code', tap(makeInput(), 'AltRight', { key: 'Process', keyCode: 21 }), TOGGLE);
check('a Hangul key reported with Alt held toggles', tap(makeInput(), 'AltRight', { key: 'HangulMode', keyCode: 21, altKey: true }), TOGGLE);
check('a Hangul key reported as AltGraph toggles', tap(makeInput(), 'AltRight', { key: 'HangulMode', keyCode: 21, altGraph: true }), TOGGLE);
check('the Hangul key toggles the session input method', tap(makeInput(), 'Lang1', { key: 'HangulMode' }), TOGGLE);
check('a Hangul key reported on the right Alt toggles it', tap(makeInput(), 'AltRight', { key: 'HangulMode' }), TOGGLE);
{
    const input = makeInput();
    input._handleKeyDown(ev('ShiftLeft', { shiftKey: true }));
    input._handleKeyDown(ev('Space', { shiftKey: true }));
    input._handleKeyUp(ev('Space', { shiftKey: true }));
    input._handleKeyUp(ev('ShiftLeft'));
    check('Shift+Space toggles it with Shift let go first and left up', input.sent,
        [`kd,${XK.Shift_L}`, `ku,${XK.Shift_L}`, ...TOGGLE]);
}
{
    const input = makeInput();
    input._handleKeyDown(ev('ShiftLeft', { shiftKey: true }));
    input._handleKeyDown(ev('Space', { shiftKey: true }));
    input._handleKeyDown(ev('Space', { shiftKey: true, repeat: true }));
    check('a held toggle toggles once', input.sent.filter((m) => m === `kd,${XK.Hangul}`).length, 1);
}

{
    const input = makeInput();
    input._compositionStart({ data: '' });
    input._compositionUpdate({ data: 'ㅎ' });
    input._compositionUpdate({ data: '하' });
    input._compositionEnd({ data: '하' });
    input._handleTextInput({ data: '하' });
    check('nothing the page IME composed reaches the wire', input.sent, []);
    check('the page IME is not tracked as composing', input.isComposing, false);
    check('what the page IME left in the field is cleared', input.cleared > 0, true);
}

{
    const on = makeInput();
    const off = makeInput(false);
    tap(on, 'KeyC', { ctrlKey: true });
    tap(off, 'KeyC', { ctrlKey: true });
    check('a shortcut chord goes out as it does without the mode', on.sent, off.sent);
    check('that chord carries Control', on.sent.includes(`kd,${XK.Control_L}`), true);
}
check('AltGr is left to the layout path', tap(makeInput(), 'KeyQ', { altGraph: true, ctrlKey: false, keyCode: 81, key: '@' }), tap(makeInput(false), 'KeyQ', { altGraph: true, keyCode: 81, key: '@' }));

check('a soft keyboard names no position and is left alone', tap(makeInput(), '', { key: 'Unidentified' }), []);
{
    const synthetic = tap(makeInput(), 'KeyG', { isTrusted: false, key: 'g', keyCode: 71 });
    const plain = tap(makeInput(false), 'KeyG', { isTrusted: false, key: 'g', keyCode: 71 });
    check('a constructed event keeps the path it has without the mode', synthetic, plain);
}

check('without the mode a composing key sends nothing', tap(makeInput(false), 'KeyG'), []);
{
    const input = makeInput(false);
    input._compositionStart({ data: '' });
    input._compositionUpdate({ data: 'ㅎ' });
    check('without the mode the preedit is streamed', input.sent.length > 0, true);
}

check('the operator turns the mode on', resolveServerIme(null, { value: true, overridden: true }, false), true);
check('the operator turns the mode off', resolveServerIme(null, { value: false, overridden: true }, true), false);
check('a server that does not say leaves the stored choice', resolveServerIme(null, { value: false, overridden: false }, true), true);
check('a server without the setting leaves the stored choice', resolveServerIme(null, undefined, true), true);
check('the URL outranks the operator', resolveServerIme(false, { value: true, overridden: true }, true), false);
check('the URL outranks the operator', resolveServerIme(true, { value: false, overridden: true }, false), true);
check('the URL turns the mode on', serverImeFromUrl('?server_ime=1'), true);
check('the URL turns the mode off', serverImeFromUrl('?a=b&server_ime=false'), false);
check('a URL that does not say leaves the stored choice', serverImeFromUrl('?a=b'), null);

process.exit(failed ? 1 : 0);
