import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { DEFAULT_APP_SETTINGS, reservedShortcutReason, validateAppSettings, type AppSettings } from "../common/app-settings";

export function restoreSettings(raw: Partial<AppSettings>): AppSettings {
  const result = { ...DEFAULT_APP_SETTINGS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...result, retentionPaused: true };
  for (const key of Object.keys(result) as (keyof typeof DEFAULT_APP_SETTINGS)[]) {
    if (key === "recordingShortcut" && typeof raw[key] === "string" && reservedShortcutReason(raw[key]!)) continue;
    try {
      const next = validateAppSettings({ ...result, [key]: raw[key] });
      Object.assign(result, { [key]: next[key] });
    } catch {
      if (key === "recordingRetentionDays") result.retentionPaused = true;
    }
  }
  if (raw.recordingRetentionDays === undefined && !("minimumRecordingSeconds" in raw && "recordingShortcut" in raw && "maximumAudioMB" in raw))
    result.retentionPaused = true;
  return result;
}

let current: AppSettings | undefined;
const settingsFile = () => path.join(app.getPath("userData"), "app-settings.json");
export function appSettings(): AppSettings {
  if (!current) {
    current = { ...DEFAULT_APP_SETTINGS };
    try {
      if (existsSync(settingsFile())) {
        const raw = JSON.parse(readFileSync(settingsFile(), "utf8"));
        current = restoreSettings(raw);
      }
    } catch (error) { current.retentionPaused = true; console.warn("Invalid global settings; using defaults", error); }
  }
  return { ...current };
}
export function saveAppSettings(value: unknown): AppSettings {
  const next = validateAppSettings(value);
  const file = settingsFile();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
  renameSync(`${file}.tmp`, file);
  current = next;
  return appSettings();
}
