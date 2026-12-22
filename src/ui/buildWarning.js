import { Alert } from 'react-native';
import { es } from './strings';

const COOLDOWN_MS = 10 * 60 * 1000;
const lastShown = new Map();

/**
 * Shown on the phone whose build was refused by someone else. Repeats are suppressed for 10 minutes so a
 * stranger (or a busy network) cannot spam the user with alerts.
 * @param {{kind:string}} warning from `node.onBuildWarning`
 * @returns {boolean} whether an alert was shown
 */
export function showBuildWarning({ kind }, now = Date.now()) {
  const text = es.buildWarning[kind];
  if (!text) return false;
  if (now - (lastShown.get(kind) ?? -Infinity) < COOLDOWN_MS) return false;
  lastShown.set(kind, now);
  Alert.alert(text.title, text.body);
  return true;
}

export const _resetBuildWarningsForTests = () => lastShown.clear();
