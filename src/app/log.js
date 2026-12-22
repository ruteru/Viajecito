/**
 * The log of the app, for people who work on it: what the camera and the checks are doing, kept out of the screens. Nothing in it is personal
 * (counts, sizes, angles, states): no names, numbers, text of documents or pictures. In a development build the last lines are also written to
 * a file in the app's own folder (`viajecito.log`, readable over adb with run-as); a release build keeps nothing and prints nothing.
 */
const MAX = 300;
const lines = [];
let sink = null;

const show = (a) =>
  a instanceof Error
    ? `${a.message}${a.stack ? ` | ${String(a.stack).split('\n').slice(0, 4).join(' / ')}` : ''}`
    : typeof a === 'string'
      ? a
      : JSON.stringify(a);

/** @param {string} tag  @param {...any} parts */
export function log(tag, ...parts) {
  if (!__DEV__) return;
  const line = `${new Date().toISOString().slice(11, 23)} ${tag} ${parts.map(show).join(' ')}`;
  lines.push(line);
  if (lines.length > MAX) lines.shift();
  console.log(line);
  sink?.(lines);
}

export const recentLog = () => lines.slice();
/** A development build gives the place the lines are written to (see services.js). */
export const setLogSink = (fn) => {
  sink = fn;
};
