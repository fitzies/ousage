import { isRunningInExpoGo, requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import type { Snapshot } from './usage';

// The Home and Lock Screen widgets (widgets/ios) fetch forge themselves. The app also hands them each
// snapshot it gets, through the app group they share, so a widget is never older than the app.
// Widgets need a native build: in Expo Go this does nothing.

/** Must match UsageCache.fileName in widgets/ios/UsageData.swift. */
const FILE = 'ousage-snapshot.json';
/** Asking iOS to redraw widgets has a budget, so not more than once a minute. */
const RELOAD_EVERY_MS = 60_000;

type Native = { widgetsDirectory: string | null; reloadAllWidgets(): void };

let native: Native | null | undefined;
let reloadedAt = 0;

function load(): Native | null {
  if (native !== undefined) return native;
  native = null;
  if (Platform.OS !== 'ios' || isRunningInExpoGo()) return native;
  // expo-widgets' native module (its index doesn't export reloadAllWidgets). The directory is in the app group.
  const module = requireOptionalNativeModule<Native>('ExpoWidgets');
  if (module?.widgetsDirectory) native = module;
  return native;
}

/** Saves the snapshot for the widgets and asks them to redraw. `force` skips the once-a-minute limit. */
export function shareWithWidgets(snapshot: Snapshot, force = false) {
  const n = load();
  if (!n?.widgetsDirectory) return;
  try {
    new File(n.widgetsDirectory, FILE).write(JSON.stringify(snapshot));
  } catch {
    return;
  }
  if (!force && Date.now() - reloadedAt < RELOAD_EVERY_MS) return;
  reloadedAt = Date.now();
  try {
    n.reloadAllWidgets();
  } catch {}
}
