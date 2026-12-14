/*
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * The screenshot button's work: fetch the server's PNG of the display this
 * page shows (`GET /api/screenshot`, which pixelflux answers from the
 * captured picture, so it works where the desktop's own screenshot tools do
 * not, such as a compositor without OpenGL) and hand it to the browser as a
 * download named `<title>_YYMMDD_HHMMSS.png`. The title is the server's
 * `ui_title` with the characters a file system refuses replaced, and the time
 * is the browser's local time when the button was pressed. One request runs at
 * a time: a press while one is under way is dropped rather than queued, since
 * the server answers a second concurrent screenshot with a busy reply anyway.
 * @module
 */
import { getRoutePrefix } from "../../../selkies-web-core/lib/util.ts";
import { sessionAuthHeaders } from "../../../selkies-web-core/lib/session-token.ts";

/** The name a file takes when the title leaves nothing usable. */
const FALLBACK_TITLE = "Selkies";

/** Characters Windows, macOS, or Linux refuse in a file name; the control characters are refused beside them. */
const RESERVED = '\\/:*?"<>|';

/** Milliseconds the object URL is kept after the click, for a browser that starts the download on a later task. */
const REVOKE_DELAY_MS = 1000;

/**
 * Whether a file system refuses `ch` in a file name.
 * @param ch One character.
 */
const unsafe = (ch: string): boolean => ch < " " || ch === "\u007f" || RESERVED.includes(ch);

/**
 * A number as two digits, zero-padded.
 * @param n A value from 0 to 99.
 */
const two = (n: number): string => String(n).padStart(2, "0");

/**
 * The download's file name for a screenshot taken at `at`.
 * @param title The session's UI title.
 * @param at When the screenshot was taken, read in local time.
 * @returns `<title>_YYMMDD_HHMMSS.png`.
 */
export function screenshotFileName(title: string, at: Date): string {
  const safe = Array.from(title, (ch) => (unsafe(ch) ? "_" : ch)).join("").trim() || FALLBACK_TITLE;
  const date = `${two(at.getFullYear() % 100)}${two(at.getMonth() + 1)}${two(at.getDate())}`;
  const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
  return `${safe}_${date}_${time}.png`;
}

/** Whether a screenshot request is under way. */
let pending = false;

/**
 * Fetches the display's screenshot and saves it as a download.
 * @param title The session's UI title, for the file name.
 * @param display The display the page shows, `primary` or `display2`.
 * @throws When the server refuses or the request fails; the message says why.
 */
export async function downloadScreenshot(title: string, display: string): Promise<void> {
  if (pending) return;
  pending = true;
  const at = new Date();
  try {
    const url = `${getRoutePrefix()}/api/screenshot?display=${encodeURIComponent(display)}`;
    const response = await fetch(url, { credentials: "same-origin", headers: sessionAuthHeaders(), cache: "no-store" });
    if (!response.ok) {
      const reason = (await response.text().catch(() => "")).trim();
      throw new Error(reason ? `${reason} (HTTP ${response.status})` : `HTTP ${response.status}`);
    }
    const href = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = href;
    link.download = screenshotFileName(title, at);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), REVOKE_DELAY_MS);
  } finally {
    pending = false;
  }
}
