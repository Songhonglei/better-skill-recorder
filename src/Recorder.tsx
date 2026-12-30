import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type {
  MicrophoneSettingsStatus,
  NarrationStatus,
  RecorderStatus,
  ScreenSettingsStatus,
  SensitiveModelStatus,
} from "../common/ipc";
import {
  DEFAULT_NARRATION_LANGUAGE,
  isNarrationLanguage,
  NARRATION_LANGUAGES,
  NARRATION_MODEL_DOWNLOAD_LABEL,
  narrationLanguageLabel,
  type NarrationLanguage,
} from "../common/narration";
import { formatMs } from "./format";
import { translateUiText, useLanguage, type UiLanguage } from "./i18n";
import { RecordingPrivacyWarning } from "./RecordingPrivacyWarning";
import { WhatsRecorded } from "./WhatsRecorded";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);
/** Mirrors the main-process global shortcut "Alt+Shift+R", per OS. */
const TOGGLE_SHORTCUT = IS_MAC ? "⌥⇧R" : "Alt+Shift+R";
type PrivacyReviewOrigin = "home" | "warning";
type NarrationLanguageMode = "auto" | "manual";

const AUTO_NARRATION_LANGUAGE = "auto";
const NARRATION_LANGUAGE_MODE_KEY = "better-skill-recorder.narration-language-mode";
const MANUAL_NARRATION_LANGUAGE_KEY = "better-skill-recorder.narration-language-manual";

function narrationLanguageForUi(language: UiLanguage): NarrationLanguage {
  return language === "zh-CN" ? "zh" : "en";
}

function savedNarrationLanguageMode(): NarrationLanguageMode {
  if (typeof window === "undefined") return "auto";
  return window.localStorage.getItem(NARRATION_LANGUAGE_MODE_KEY) === "manual"
    ? "manual"
    : "auto";
}

function savedManualNarrationLanguage(): NarrationLanguage {
  if (typeof window === "undefined") return DEFAULT_NARRATION_LANGUAGE;
  const saved = window.localStorage.getItem(MANUAL_NARRATION_LANGUAGE_KEY);
  return isNarrationLanguage(saved) ? saved : DEFAULT_NARRATION_LANGUAGE;
}

/** The HUD fills the window (`height:100vh`), so its own box can't reveal how tall the
 *  content actually is. Sum the in-flow children (skipping absolute/fixed overlays like
 *  scrims, popovers and the privacy sheet) to get the natural content height the window
 *  should shrink/grow to. */
function measureHudHeight(hud: HTMLElement): number {
  const style = getComputedStyle(hud);
  const gap = parseFloat(style.rowGap || style.gap) || 0;
  let total = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  let inFlow = 0;
  for (const child of Array.from(hud.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const cs = getComputedStyle(child);
    if (cs.position === "absolute" || cs.position === "fixed" || cs.display === "none") continue;
    total += child.getBoundingClientRect().height;
    inFlow += 1;
  }
  if (inFlow > 1) total += gap * (inFlow - 1);
  return Math.ceil(total);
}

export function Recorder() {
  const { language } = useLanguage();
  const [status, setStatus] = useState<RecorderStatus | null>(null);
  const [shortcutReady, setShortcutReady] = useState(true);
  const [recordingShortcut, setRecordingShortcut] = useState(TOGGLE_SHORTCUT);
  useEffect(() => {
    const refresh = () => {
      void window.skillRecorder.appSettings().then(settings => setRecordingShortcut(IS_MAC ? settings.recordingShortcut.replace("Command", "⌘").replace("Control", "⌃").replace("Alt", "⌥").replace("Shift", "⇧").replaceAll("+", "") : settings.recordingShortcut));
      void window.skillRecorder.shortcutStatus().then(setShortcutReady);
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const [screenChecking, setScreenChecking] = useState(false);
  const [screenCheckMessage, setScreenCheckMessage] = useState("");
  async function checkScreens() {
    if (screenChecking) return;
    setScreenChecking(true);
    setScreenCheckMessage("");
    try {
      const next = await window.skillRecorder.screenSettings();
      setScreenSettings(next);
      setScreenActionError(null);
      setScreenCheckMessage(next.error ? "Screen access is still unavailable — allow it in System Settings and restart the app" : "Screen detection complete");
    } catch {
      setScreenCheckMessage("Screen detection failed — restart the app and try again");
    } finally { setScreenChecking(false); }
  }
  const [narrationStatus, setNarrationStatus] = useState<NarrationStatus | null>(null);
  const [microphoneSettings, setMicrophoneSettings] =
    useState<MicrophoneSettingsStatus | null>(null);
  const [screenSettings, setScreenSettings] =
    useState<ScreenSettingsStatus | null>(null);
  const [privacyReviewOrigin, setPrivacyReviewOrigin] =
    useState<PrivacyReviewOrigin | null>(null);
  const [showProtection, setShowProtection] = useState(false);
  const [showRecordingWarning, setShowRecordingWarning] = useState(false);
  const [warningStarting, setWarningStarting] = useState(false);
  const [showNarrationSettings, setShowNarrationSettings] = useState(false);
  const [narrationLanguage, setSelectedNarrationLanguage] =
    useState<NarrationLanguage>(DEFAULT_NARRATION_LANGUAGE);
  const [narrationLanguageMode, setNarrationLanguageMode] =
    useState<NarrationLanguageMode>(savedNarrationLanguageMode);
  const [manualNarrationLanguage, setManualNarrationLanguage] =
    useState<NarrationLanguage>(savedManualNarrationLanguage);
  const [narrationLanguagePending, setNarrationLanguagePending] = useState(false);
  const [sensitive, setSensitive] = useState<SensitiveModelStatus | null>(null);
  const [advancedPending, setAdvancedPending] = useState(false);
  const [microphonePending, setMicrophonePending] = useState(false);
  const [microphoneActionError, setMicrophoneActionError] = useState<string | null>(null);
  const [screenPending, setScreenPending] = useState(false);
  const [screenActionError, setScreenActionError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [sessionCount, setSessionCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const narrationSettingsRef = useRef<HTMLElement>(null);
  const hudRef = useRef<HTMLDivElement>(null);

  const countRequest = useRef(0);
  const refreshCount = useCallback(async () => {
    const request = ++countRequest.current;
    const counts = await window.skillRecorder.sessionCounts().catch(() => null);
    if (!counts || request !== countRequest.current) return;
    setSessionCount(counts.total);
    setPendingCount(counts.pending);
  }, []);

  const applyRecorderStatus = useCallback((next: RecorderStatus) => {
    setStatus(next);
    setSelectedNarrationLanguage(next.narrationLanguage);
  }, []);

  useEffect(() => {
    void window.skillRecorder.status().then(applyRecorderStatus);
    void window.skillRecorder.shortcutStatus().then(setShortcutReady).catch(() => setShortcutReady(false));
    void window.skillRecorder.narrationStatus().then(setNarrationStatus);
    void window.skillRecorder.microphoneSettings().then(setMicrophoneSettings);
    void window.skillRecorder.screenSettings().then(setScreenSettings);
    void window.skillRecorder.sensitiveModelStatus().then(setSensitive);
    const offCounts = window.skillRecorder.onSessionsChanged(refreshCount);
    const offRecorder = window.skillRecorder.onStatusChanged(applyRecorderStatus);
    const offNarration = window.skillRecorder.onNarrationStatusChanged(setNarrationStatus);
    const offMicrophones =
      window.skillRecorder.onMicrophoneSettingsChanged(setMicrophoneSettings);
    const offScreens =
      window.skillRecorder.onScreenSettingsChanged(setScreenSettings);
    const offSensitive = window.skillRecorder.onSensitiveModelStatusChanged(setSensitive);
    return () => {
      offCounts();
      offRecorder();
      offNarration();
      offMicrophones();
      offScreens();
      offSensitive();
    };
  }, [applyRecorderStatus, refreshCount]);

  useEffect(() => {
    return window.skillRecorder.onRecordingPrivacyWarningRequested(() => {
      setShowNarrationSettings(false);
      setShowRecordingWarning(true);
    });
  }, []);

  // The analyze step happens in the library window, so re-check how many
  // recordings still need analysis whenever the recorder regains focus.
  useEffect(() => {
    const onFocus = () => void refreshCount();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refreshCount]);

  const recording = status?.state === "recording";
  const transitioning = status?.transition !== "none";
  const startedAt = status?.startedAt ?? null;
  const justSaved = !recording && status?.lastFinish?.outcome === "saved";
  const justDiscarded = !recording && status?.lastFinish?.outcome === "discarded";
  const narrate = microphoneSettings?.narrationEnabled ?? false;
  const desiredNarrationLanguage =
    narrationLanguageMode === "auto"
      ? narrationLanguageForUi(language)
      : manualNarrationLanguage;
  const narrationLanguageName = translateUiText(
    narrationLanguageLabel(narrationLanguage),
    language,
  );
  const advancedOn = sensitive?.enabled ?? true;
  const selectedScreenLabel =
    screenSettings?.selectedSourceLabel ?? "Loading screens...";

  useEffect(() => {
    if (recording) {
      setShowNarrationSettings(false);
    }
  }, [recording]);

  useEffect(() => {
    if (
      !status ||
      status.state === "recording" ||
      status.transition !== "none" ||
      status.narrationLanguage === desiredNarrationLanguage
    ) {
      return;
    }

    setNarrationLanguagePending(true);
    void (async () => {
      try {
        const result = await window.skillRecorder.setNarrationLanguage(
          desiredNarrationLanguage,
        );
        if (!result.ok) {
          window.alert(result.error ?? "Could not change the narration language.");
        }
        applyRecorderStatus(await window.skillRecorder.status());
      } catch (error) {
        window.alert(
          error instanceof Error ? error.message : "Could not change the narration language.",
        );
      } finally {
        setNarrationLanguagePending(false);
      }
    })();
  }, [
    applyRecorderStatus,
    desiredNarrationLanguage,
    status?.narrationLanguage,
    status?.state,
    status?.transition,
  ]);

  useEffect(() => {
    if (!showNarrationSettings) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowNarrationSettings(false);
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || narrationSettingsRef.current?.contains(target)) return;
      setShowNarrationSettings(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [showNarrationSettings]);

  // Keep the fixed-width HUD window sized to its content: no dead space in short
  // states, no clipping when the doctor reveals an extra model row. Observers catch
  // both row add/remove (MutationObserver) and reflow/size changes (ResizeObserver).
  useLayoutEffect(() => {
    const hud = hudRef.current;
    if (!hud) return;
    let frame = 0;
    const report = () => {
      frame = 0;
      window.skillRecorder.fitRecorderHeight?.(measureHudHeight(hud));
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(report);
    };
    const ro = new ResizeObserver(schedule);
    const observeChildren = () => {
      ro.disconnect();
      for (const child of Array.from(hud.children)) ro.observe(child);
    };
    const mo = new MutationObserver(() => {
      observeChildren();
      schedule();
    });
    observeChildren();
    mo.observe(hud, { childList: true });
    schedule();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  // Refresh the library count whenever a recording finishes.
  useEffect(() => {
    if (!recording) void refreshCount();
  }, [recording, status?.lastSession?.processed, refreshCount]);

  useEffect(() => {
    if (!recording || startedAt == null) {
      setElapsed(0);
      return;
    }
    const id = setInterval(() => setElapsed(Date.now() - startedAt), 500);
    return () => clearInterval(id);
  }, [recording, startedAt]);

  const toggle = useCallback(async () => {
    if (recording) {
      const res = await window.skillRecorder.stop();
      if (!res.ok) window.alert(res.error ?? "Action failed");
      applyRecorderStatus(await window.skillRecorder.status());
      return;
    }

    const res = await window.skillRecorder.start();
    if (res.privacyWarningRequired) {
      setShowRecordingWarning(true);
      return;
    }
    if (!res.ok) window.alert(res.error ?? "Action failed");
    applyRecorderStatus(await window.skillRecorder.status());
  }, [applyRecorderStatus, recording]);

  const startAfterWarning = useCallback(async () => {
    setWarningStarting(true);
    const res = await window.skillRecorder.confirmStart();
    if (!res.ok) {
      setWarningStarting(false);
      window.alert(res.error ?? "Could not start recording.");
      return;
    }
    setShowRecordingWarning(false);
    setWarningStarting(false);
    applyRecorderStatus(await window.skillRecorder.status());
  }, [applyRecorderStatus]);

  const openPrivacyReview = useCallback((origin: PrivacyReviewOrigin) => {
    setShowRecordingWarning(false);
    setPrivacyReviewOrigin(origin);
  }, []);

  const closePrivacyReview = useCallback(() => {
    const returnToWarning = privacyReviewOrigin === "warning";
    setPrivacyReviewOrigin(null);
    if (returnToWarning) setShowRecordingWarning(true);
  }, [privacyReviewOrigin]);

  const completePrivacyReview = useCallback(async () => {
    await window.skillRecorder.markRecordingPrivacyReviewed();
    setPrivacyReviewOrigin(null);
    setShowRecordingWarning(false);
  }, []);

  const selectNarrationLanguage = useCallback(
    (value: string) => {
      if (value === AUTO_NARRATION_LANGUAGE) {
        window.localStorage.setItem(NARRATION_LANGUAGE_MODE_KEY, "auto");
        setNarrationLanguageMode("auto");
        return;
      }
      if (!isNarrationLanguage(value)) {
        window.alert("Unsupported narration language.");
        return;
      }
      window.localStorage.setItem(NARRATION_LANGUAGE_MODE_KEY, "manual");
      window.localStorage.setItem(MANUAL_NARRATION_LANGUAGE_KEY, value);
      setManualNarrationLanguage(value);
      setNarrationLanguageMode("manual");
    },
    [],
  );

  const toggleNarration = useCallback(async () => {
    if (!microphoneSettings) return;
    setMicrophonePending(true);
    setMicrophoneActionError(null);
    const result = await window.skillRecorder.setNarrationEnabled(
      !microphoneSettings.narrationEnabled,
    );
    setMicrophoneSettings(result.status);
    if (!result.ok) {
      setMicrophoneActionError(
        result.error ?? "Could not update the narration preference.",
      );
      setShowNarrationSettings(true);
    }
    setMicrophonePending(false);
  }, [microphoneSettings]);

  const selectMicrophone = useCallback(async (deviceId: string) => {
    setMicrophonePending(true);
    setMicrophoneActionError(null);
    const result = await window.skillRecorder.selectMicrophone(deviceId);
    setMicrophoneSettings(result.status);
    if (!result.ok) {
      setMicrophoneActionError(
        result.error ?? "Could not select that microphone.",
      );
    }
    setMicrophonePending(false);
  }, []);

  const selectScreen = useCallback(async (sourceId: string) => {
    setScreenPending(true);
    setScreenActionError(null);
    const result = await window.skillRecorder.selectScreen(sourceId);
    setScreenSettings(result.status);
    if (!result.ok) {
      setScreenActionError(result.error ?? "Could not select that screen.");
    }
    setScreenPending(false);
  }, []);

  const openLibrary = useCallback(() => {
    void window.skillRecorder.openLibrary();
  }, []);

  const downloadNarrationModel = useCallback(async () => {
    const res = await window.skillRecorder.downloadNarrationModel();
    if (!res.ok) window.alert(res.error ?? "Could not download the voice transcription model.");
  }, []);

  const toggleAdvanced = useCallback(async () => {
    if (!sensitive) return;
    const next = !sensitive.enabled;
    setAdvancedPending(true);
    setSensitive((s) => (s ? { ...s, enabled: next } : s)); // optimistic; real state follows
    const res = await window.skillRecorder.setAdvancedProtection(next);
    if (!res.ok) {
      void window.skillRecorder.sensitiveModelStatus().then(setSensitive);
      window.alert(res.error ?? "Could not update advanced protection.");
    }
    setAdvancedPending(false);
  }, [sensitive]);

  const downloadSensitiveModels = useCallback(async () => {
    const res = await window.skillRecorder.downloadSensitiveModels();
    if (!res.ok) window.alert(res.error ?? "Could not download the protection models.");
  }, []);

  return (
    <div className="hud" ref={hudRef} data-language={language}>
      <div className="transport">
        <button
          className={`record ${recording ? "on" : ""}`}
          onClick={toggle}
          disabled={transitioning || microphonePending || screenPending}
          aria-label={recording ? "Stop recording" : "Start recording"}
        >
          <span className="record-glyph" />
        </button>
        <div className={`timecode ${recording ? "live" : ""}`}>
          {recording ? formatMs(elapsed) : "00:00"}
        </div>
        <div className="transport-sub">
          {recording
            ? `${status?.eventCount ?? 0} events captured`
            : status?.lastFinish?.outcome === "partial"
              ? "Incomplete recording. Check the recording details"
            : justSaved
              ? "Capture saved. Open Sessions to analyze"
              : justDiscarded
                ? "Recording discarded"
              : screenSettings?.error
                ? "Screen capture needs attention"
                : `Ready to capture · ${selectedScreenLabel}`}
        </div>
      </div>

      <section ref={narrationSettingsRef} className={`narrate ${narrate ? "on" : ""}`}>
        <div className="narrate-head">
          <button
            className="narrate-toggle"
            role="switch"
            aria-checked={narrate}
            aria-busy={microphonePending}
            onClick={() => void toggleNarration()}
            disabled={
              !microphoneSettings ||
              microphonePending ||
              recording ||
              transitioning
            }
          >
            <span className="narrate-icon" aria-hidden>
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                <rect
                  x="7.5"
                  y="2.5"
                  width="5"
                  height="9"
                  rx="2.5"
                  stroke="currentColor"
                  strokeWidth="1.4"
                />
                <path
                  d="M5 9.2a5 5 0 0 0 10 0"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
                <path
                  d="M10 14.2v3"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            <span className="narrate-text">
              <span className="narrate-label">Narrate</span>
              <span className="narrate-sub">
                {microphonePending
                  ? "Requesting microphone access..."
                  : microphoneActionError || microphoneSettings?.error
                    ? "Microphone needs attention"
                    : recording
                      ? narrate
                        ? `Listening · ${narrationLanguageName}`
                        : "Voice off for this recording"
                      : narrate
                        ? narrationLanguageName
                        : "Explain out loud (optional)"}
              </span>
            </span>
          </button>
          <button
            className={`narrate-settings-toggle ${showNarrationSettings ? "open" : ""}`}
            aria-label="Recording settings"
            aria-controls="recording-settings"
            aria-expanded={showNarrationSettings}
            title="Recording settings"
            disabled={microphonePending || screenPending || recording || transitioning}
            onClick={() => {
              setMicrophoneActionError(null);
              setScreenActionError(null);
              setShowNarrationSettings((open) => !open);
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
              <path
                fill="currentColor"
                d="M19.43 12.98c.04-.32.07-.65.07-.98s-.03-.66-.07-.98l2.11-1.65a.5.5 0 0 0 .12-.64l-2-3.46a.5.5 0 0 0-.6-.22l-2.49 1a7.2 7.2 0 0 0-1.69-.98l-.38-2.65A.5.5 0 0 0 14 2h-4a.5.5 0 0 0-.5.42l-.38 2.65c-.61.25-1.17.58-1.69.98l-2.49-1a.5.5 0 0 0-.6.22l-2 3.46a.5.5 0 0 0 .12.64l2.11 1.65a7.7 7.7 0 0 0 0 1.96l-2.11 1.65a.5.5 0 0 0-.12.64l2 3.46a.5.5 0 0 0 .6.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65A.5.5 0 0 0 10 22h4a.5.5 0 0 0 .5-.42l.38-2.65c.61-.25 1.17-.58 1.69-.98l2.49 1a.5.5 0 0 0 .6-.22l2-3.46a.5.5 0 0 0-.12-.64zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"
              />
            </svg>
          </button>
          <button
            type="button"
            className="narrate-switch-btn"
            aria-hidden
            tabIndex={-1}
            disabled={
              !microphoneSettings ||
              microphonePending ||
              recording ||
              transitioning
            }
            onClick={() => void toggleNarration()}
          >
            <span className={`narrate-switch ${narrate ? "on" : ""}`}>
              <span className="narrate-knob" />
            </span>
          </button>
        </div>

        {showNarrationSettings && (
          <>
            <button
              type="button"
              className="narrate-scrim"
              aria-hidden
              tabIndex={-1}
              onClick={() => setShowNarrationSettings(false)}
            />
            <div id="recording-settings" className="narrate-settings">
            {narrationStatus && narrationStatus.model !== "ready" && <VoiceModelRow status={narrationStatus} recording={recording} onDownload={downloadNarrationModel} />}
            <label htmlFor="narrate-language">Language</label>
            <div className="narrate-select-wrap">
              <select
                id="narrate-language"
                value={
                  narrationLanguageMode === "auto"
                    ? AUTO_NARRATION_LANGUAGE
                    : manualNarrationLanguage
                }
                disabled={
                  narrationLanguagePending || microphonePending || recording || transitioning
                }
                onChange={(event) =>
                  selectNarrationLanguage(event.currentTarget.value)
                }
                title={
                  language === "zh-CN"
                    ? "转写文本将使用此语言"
                    : "The transcript stays in this language"
                }
              >
                <option value={AUTO_NARRATION_LANGUAGE}>
                  {language === "zh-CN" ? "跟随界面（中文）" : "Follow interface (English)"}
                </option>
                {NARRATION_LANGUAGES.map(({ code, label }) => (
                  <option key={code} value={code}>
                    {translateUiText(label, language)}
                  </option>
                ))}
              </select>
              <span className="narrate-select-chevron" aria-hidden>
                ▾
              </span>
            </div>

            <label htmlFor="narrate-microphone">Microphone</label>
            <div className="narrate-select-wrap">
              <select
                id="narrate-microphone"
                value={microphoneSettings?.selectedDeviceId ?? ""}
                disabled={microphonePending || recording || transitioning}
                onChange={(event) => void selectMicrophone(event.target.value)}
              >
                {microphoneSettings ? (
                  microphoneSettings.devices.map((device) => (
                    <option key={device.id} value={device.id}>
                      {device.label}
                    </option>
                  ))
                ) : (
                  <option value="">Loading microphones...</option>
                )}
              </select>
              <span className="narrate-select-chevron" aria-hidden>
                ▾
              </span>
            </div>
            <label htmlFor="recording-screen">Screen</label>
            <div className="narrate-select-wrap">
              <select
                id="recording-screen"
                value={screenSettings?.selectedSourceId ?? ""}
                disabled={
                  screenPending ||
                  recording ||
                  transitioning ||
                  !screenSettings ||
                  screenSettings.screens.length === 0
                }
                onChange={(event) => void selectScreen(event.target.value)}
              >
                {screenSettings?.screens.length ? (
                  screenSettings.screens.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.label}
                    </option>
                  ))
                ) : (
                  <option value="">
                    {screenSettings ? "No screens available" : "Loading screens..."}
                  </option>
                )}
              </select>
              <span className="narrate-select-chevron" aria-hidden>
                ▾
              </span>
            </div>
            {(microphoneActionError ||
              microphoneSettings?.error ||
              microphoneSettings?.fallback) && (
              <p
                className={`narrate-settings-note ${
                  microphoneActionError || microphoneSettings?.error
                    ? "error"
                    : "warn"
                }`}
                role={
                  microphoneActionError || microphoneSettings?.error
                    ? "alert"
                    : undefined
                }
              >
                {microphoneActionError ??
                  microphoneSettings?.error ??
                  microphoneSettings?.fallback}
              </p>
            )}
            {(screenActionError ||
              screenSettings?.error ||
              screenSettings?.fallback) && (
              <p
                className={`narrate-settings-note ${
                  screenActionError || screenSettings?.error
                    ? "error"
                    : "warn"
                }`}
                role={
                  screenActionError || screenSettings?.error
                    ? "alert"
                    : undefined
                }
              >
                {screenActionError ??
                  screenSettings?.error ??
                  screenSettings?.fallback}
              </p>
            )}
            {(screenSettings?.error || screenChecking || screenCheckMessage) && <div className="screen-recovery-actions">
              <button type="button" onClick={() => void window.skillRecorder.screenPermissions().catch(() => setScreenCheckMessage("Open System Settings manually to allow screen recording"))}>
                <svg viewBox="0 0 20 20" fill="none" aria-hidden><rect x="2" y="3" width="16" height="11" rx="2" stroke="currentColor" strokeWidth="1.5"/><path d="M7 17h6m-3-3v3" stroke="currentColor" strokeWidth="1.5"/></svg>
                Screen permission
              </button>
              <button type="button" disabled={screenChecking} aria-busy={screenChecking} onClick={() => void checkScreens()}>
                <svg viewBox="0 0 20 20" fill="none" aria-hidden><path d="M16 8a6 6 0 1 0 0 5M16 3v5h-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
                {screenChecking ? "Checking screens…" : "Refresh screens"}
              </button>
            </div>}
            {screenCheckMessage && <p className="screen-recovery-feedback" role="status">{screenCheckMessage}</p>}
            </div>
          </>
        )}
      </section>

      <section className={`narrate protection-control ${advancedOn ? "on" : ""}`}>
        <span className="narrate-icon" aria-hidden><svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M10 2.5 4 4.8v4.3c0 3.4 2.4 6.2 6 7.4 3.6-1.2 6-4 6-7.4V4.8L10 2.5Z" stroke="currentColor" strokeWidth="1.4"/><path d="m7 10 2 2 4-4" stroke="currentColor" strokeWidth="1.4"/></svg></span>
        <div className="narrate-text">
          <div className="protection-title"><span className="narrate-label">Privacy and security protection</span><button type="button" className="protection-info" aria-label="About privacy and security protection" onClick={() => setShowProtection(true)}>ⓘ</button></div>
          <span className="narrate-sub">{advancedOn ? "Hide sensitive details before analysis" : "Protection off"}</span>
        </div>
        <button type="button" className="narrate-switch-btn" role="switch" aria-label="Privacy and security protection" aria-checked={advancedOn} aria-busy={advancedPending} disabled={!sensitive || advancedPending || recording || transitioning} onClick={() => void toggleAdvanced()}>
          <span className={`narrate-switch ${advancedOn ? "on" : ""}`} aria-hidden><span className="narrate-knob" /></span>
        </button>
      </section>

      <button
        className={`sessions-open ${pendingCount > 0 ? "has-new" : ""}`}
        onClick={openLibrary}
        aria-label={
          pendingCount > 0
            ? `Review sessions, ${pendingCount} ready to analyze`
            : sessionCount === 0
              ? "Review sessions, nothing recorded yet"
              : `Review sessions, ${sessionCount} recorded`
        }
      >
        <span className="sessions-open-icon" aria-hidden>
          <svg width="19" height="19" viewBox="0 0 20 20" fill="none">
            <path
              d="M10 2.6 3.2 6 10 9.4 16.8 6 10 2.6Z"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M3.4 10 10 13.3 16.6 10"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M3.4 13.6 10 16.9 16.6 13.6"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="sessions-open-text">
          <span className="sessions-open-label">
            Review sessions
            {pendingCount > 0 && <span className="sessions-open-flag">{pendingCount}</span>}
          </span>
          <span className={`sessions-open-sub ${pendingCount > 0 ? "is-new" : ""}`}>
            {pendingCount > 0
              ? `${pendingCount} ready to analyze`
              : sessionCount === 0
                ? "No recordings yet"
                : `${sessionCount} recording${sessionCount === 1 ? "" : "s"}`}
          </span>
        </span>
        <span className="sessions-open-chevron" aria-hidden>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path
              d="M6 4l4 4-4 4"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      <div className="recorder-footer">
        {shortcutReady ? <p className="hint">{recordingShortcut} starts recording from anywhere</p> : <>
          <p className="hint" role="status">Shortcut unavailable — use the record button or release the shortcut in another app</p>
          <button className="recording-help" type="button" onClick={() => void window.skillRecorder.shortcutRetry().then(setShortcutReady)}>Retry shortcut</button>
        </>}
        <button type="button" className="recording-help" onClick={() => openPrivacyReview("home")}>Recording guide</button>
      </div>
      {showProtection && <WhatsRecorded mode="protection" onClose={() => setShowProtection(false)} onReviewed={() => setShowProtection(false)} sensitive={sensitive} onDownload={downloadSensitiveModels} />}

      {showRecordingWarning && (
        <RecordingPrivacyWarning
          starting={warningStarting}
          onStart={() => void startAfterWarning()}
          onReview={() => openPrivacyReview("warning")}
          onClose={() => setShowRecordingWarning(false)}
        />
      )}
      {privacyReviewOrigin && (
        <WhatsRecorded
          onClose={closePrivacyReview}
          onReviewed={() => void completePrivacyReview()}
          sensitive={sensitive}
          onDownload={downloadSensitiveModels}
        />
      )}
    </div>
  );
}

type RowStatus = "good" | "warn" | "bad";

function Row({
  label,
  status,
  note,
  action,
}: {
  label: string;
  status: RowStatus;
  note: string;
  action?: { label: string; disabled?: boolean; onClick: () => void };
}) {
  const symbol = status === "good" ? "✓" : status === "warn" ? "!" : "✕";
  return (
    <div className="row">
      <span className={`badge ${status}`}>{symbol}</span>
      <span className="row-label">{label}</span>
      <span className="row-note">{note}</span>
      {action && (
        <button className="row-action" disabled={action.disabled} onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}

function VoiceModelRow({
  status,
  recording,
  onDownload,
}: {
  status: NarrationStatus;
  recording: boolean;
  onDownload: () => void;
}) {
  if (status.phase === "downloading") {
    const progress = status.progress == null ? "downloading" : `${status.progress}%`;
    return <Row label="voice transcription" status="warn" note={progress} />;
  }
  if (status.phase === "loading") {
    return <Row label="voice transcription" status="warn" note="preparing" />;
  }
  if (status.model === "ready") {
    return <Row label="voice transcription" status="good" note="on-device · multilingual" />;
  }
  return (
    <Row
      label="voice transcription"
      status="warn"
      note={
        status.model === "error"
          ? "download failed"
          : `${NARRATION_MODEL_DOWNLOAD_LABEL} · multilingual`
      }
      action={{
        label: status.model === "error" ? "retry" : "download",
        disabled: recording,
        onClick: onDownload,
      }}
    />
  );
}
