'use strict';
// Electron's net.fetch builds its Response inside an event handler: an answer whose HTTP status is outside 200-599
// (0, 600, 999… sent by some proxies, antivirus filters or captive portals) throws there, out of every try/catch.
// The player saw « A JavaScript error occurred in the main process: init["status"] must be in the range of 200 to 599 »
// and the request never settled. Two guards:
//  - guardSession: such a status is read as 502 Bad Gateway before Electron sees it, and logged with its address;
//  - guardProcess: whatever still escapes is logged; only this known network case skips the error box.

// 1xx is handled by Chromium itself (101 is a WebSocket upgrade); a Response only takes 200-599.
const badStatus = code => !Number.isInteger(code) || code < 100 || code > 599 || (code < 200 && code !== 101);

function guardSession(session, log = () => {}) {
  session.webRequest.onHeadersReceived((details, callback) => {
    if (!badStatus(details.statusCode)) return callback({});
    log(`net: ${String(details.url).slice(0, 300)} answered HTTP ${details.statusCode} (${String(details.statusLine || '').slice(0, 80)}), read as 502`);
    callback({ statusLine: 'HTTP/1.1 502 Bad Gateway', responseHeaders: details.responseHeaders });
  });
}

const isNetStatusError = error => error instanceof RangeError && /init\["status"\] must be in the range of 200 to 599/.test(String(error.message));

function guardProcess(proc, { log = () => {}, showErrorBox = () => {} } = {}) {
  proc.on('uncaughtException', error => {
    const stack = String(error && (error.stack || error.message) || error);
    log(`uncaught exception: ${stack}`);
    if (isNetStatusError(error)) return;
    // Every other failure keeps the box Electron shows by default: nothing real is hidden.
    showErrorBox('A JavaScript error occurred in the main process', `Uncaught Exception:\n${stack}`);
  });
  proc.on('unhandledRejection', reason => log(`unhandled rejection: ${String(reason && (reason.stack || reason.message) || reason)}`));
}

module.exports = { badStatus, guardSession, guardProcess, isNetStatusError };
