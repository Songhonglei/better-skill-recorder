import { useCallback, useEffect, useRef, useState } from "react";
import type { Analysis, AnalysisStep } from "../common/analysis";
import type { AgentProviderSettings } from "../common/provider-settings";
import type { AnalyzeProgress, NarrationStatus, SensitiveReport, SessionSummary } from "../common/ipc";
import type { SkillArchitecture } from "../common/skill";
import { AutomationBuilderView, SkillBuilderView, TargetPicker, launchFootStatus, type LaunchTarget } from "./SkillCreation";
import { AnalysisError } from "./AnalysisError";
import {
  DEFAULT_NARRATION_LANGUAGE,
  NARRATION_MODEL_DOWNLOAD_LABEL,
  narrationLanguageLabel,
} from "../common/narration";
import { AnalysisStepTiles } from "./plan-edit";
import { formatBytes, formatDur, formatWhen, shortLabel } from "./format";
import { SensitiveReview } from "./SensitiveReview";
import { ProviderSettings } from "./ProviderSettings";
import { AdvancedSettings } from "./AdvancedSettings";
import { LanguageSwitcher, useLanguage } from "./i18n";
import { ThemeSwitcher } from "./theme";

type LibraryView = "sessions" | "model" | "advanced";

const RecorderMark = () => (
  <span className="lib-mark" aria-hidden>
    <svg viewBox="0 0 64 64" focusable="false">
      <defs>
        <linearGradient id="brand-pulse" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#c7fff7" />
          <stop offset="0.42" stopColor="#7ff5e4" />
          <stop offset="1" stopColor="#39cdbd" />
        </linearGradient>
        <radialGradient id="brand-breath" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(32 32) rotate(90) scale(8)">
          <stop stopColor="#ff796a" />
          <stop offset="0.72" stopColor="#f04432" />
          <stop offset="1" stopColor="#cf2e21" />
        </radialGradient>
      </defs>
      <g className="brand-pulses" fill="url(#brand-pulse)">
        <rect x="27.5" y="4" width="9" height="19" rx="4.5" />
        <rect x="27.5" y="41" width="9" height="19" rx="4.5" />
        <rect x="7" y="22.5" width="9" height="19" rx="4.5" />
        <rect x="48" y="22.5" width="9" height="19" rx="4.5" />
      </g>
      <circle className="brand-breath" cx="32" cy="32" r="6.5" fill="url(#brand-breath)" />
      <circle cx="30.2" cy="29.8" r="1.5" fill="#ffd4ce" fillOpacity="0.86" />
    </svg>
  </span>
);

export function Library() {
  const { language } = useLanguage();
  const [view, setView] = useState<LibraryView>("sessions");
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [narrationStatus, setNarrationStatus] = useState<NarrationStatus | null>(null);
  const [providerSettings, setProviderSettings] = useState<AgentProviderSettings | null>(null);

  const loadVersion = useRef(0);
  const loadSessions = useCallback(async () => {
    const version = ++loadVersion.current;
    const list = await window.skillRecorder.listSessions().catch(() => null);
    if (version !== loadVersion.current) return;
    if (!list) {
      setNotice("Could not load recordings. Reopen the library to retry.");
      setLoaded(true);
      return;
    }
    setSessions(list);
    setLoaded(true);
    setSelectedId(prev => list.some(s => s.id === prev) ? prev : list[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void loadSessions();
    const off = window.skillRecorder.onSessionsChanged(loadSessions);
    const status = window.skillRecorder.onStatusChanged((s) => {
      if (s.state !== "recording") void loadSessions();
    });
    return () => { off(); status(); };
  }, [loadSessions]);

  useEffect(() => {
    void window.skillRecorder.narrationStatus().then(setNarrationStatus);
    return window.skillRecorder.onNarrationStatusChanged((next) => {
      setNarrationStatus(next);
      if (next.phase === "idle") void loadSessions();
    });
  }, [loadSessions]);

  useEffect(() => {
    void window.skillRecorder.agentSettings().then((settings) => {
      setProviderSettings(settings);
      if (!settings.configured) setView("model");
    });
    return window.skillRecorder.onAgentSettingsChanged(setProviderSettings);
  }, []);

  const deleteSession = useCallback(async (id: string) => {
    setNotice(null);
    const res = await window.skillRecorder.deleteSession(id);
    if (!res.ok) {
      setNotice(res.error ?? "Could not delete this recording.");
      return;
    }
    loadVersion.current++;
    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === id);
      const next = prev.filter((s) => s.id !== id);
      setSelectedId((cur) => {
        if (cur !== id) return cur;
        if (next.length === 0) return null;
        return (next[idx] ?? next[next.length - 1]).id;
      });
      return next;
    });
  }, []);

  const selected = sessions.find((s) => s.id === selectedId) ?? null;

  return (
    <div className="lib" data-language={language}>
      <aside className="lib-list">
        <div className="lib-brand">
          <RecorderMark />
          <span>
            <strong>Better Skill Recorder</strong>
          </span>
        </div>
        <nav className="lib-nav" aria-label="Library sections">
          <button className={view === "sessions" ? "active" : ""} onClick={() => setView("sessions")}>
            <span className="lib-nav-icon" aria-hidden>◫</span>
            Recordings
            <span className="lib-nav-count">{sessions.length}</span>
          </button>
          <button className={view === "model" ? "active" : ""} onClick={() => setView("model")}>
            <span className="lib-nav-icon model" aria-hidden>✦</span>
            <span className="lib-nav-copy">
              <strong>Model management</strong>
              <span className="lib-nav-model-separator" aria-hidden>·</span>
              <small data-no-localize>
                {providerSettings?.model || (language === "zh-CN" ? "待配置" : "Setup required")}
              </small>
            </span>
            <span className={`lib-nav-signal custom ${providerSettings?.configured ? "" : "needs-setup"}`} aria-hidden />
          </button>
          <button className={view === "advanced" ? "active" : ""} onClick={() => setView("advanced")}>
            <span className="lib-nav-icon" aria-hidden>⚙</span>
            {language === "zh-CN" ? "高级设置" : "Advanced settings"}
          </button>
        </nav>
        <div className="lib-divider" />
        {view === "sessions" && (
          <>
            <div className="lib-list-head">
              <span className="eyebrow">RECENT SESSIONS</span>
              <span className="pill">{sessions.length}</span>
            </div>
            {notice && (
              <button className="sess-notice" onClick={() => setNotice(null)} title="Dismiss">
                {notice}
              </button>
            )}
            <div className="lib-list-scroll">
              <SessionsList
                sessions={sessions}
                loaded={loaded}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onDelete={deleteSession}
              />
            </div>
          </>
        )}
      </aside>
      <main className="lib-detail">
        <div className="interface-controls">
          <ThemeSwitcher />
          <LanguageSwitcher />
        </div>
        {view === "advanced" ? <AdvancedSettings /> : view === "model" ? (
          <ProviderSettings initial={providerSettings} onChanged={setProviderSettings} />
        ) : selected ? (
          <AnalysisWorkspace
            key={selected.id}
            summary={selected}
            narrationStatus={narrationStatus}
            onChanged={loadSessions}
            modelConfigured={providerSettings?.configured ?? false}
            onConfigureModel={() => setView("model")}
          />
        ) : (
          <div className="detail-empty">
            <span className="eyebrow">No session selected</span>
            <p>Pick a recording on the left to review its reconstructed intent and steps.</p>
          </div>
        )}
      </main>
    </div>
  );
}

/* --- Sessions list -------------------------------------------------------- */

function SessionsList({
  sessions,
  loaded,
  selectedId,
  onSelect,
  onDelete,
}: {
  sessions: SessionSummary[];
  loaded: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void | Promise<void>;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);

  if (sessions.length === 0) {
    return <p className="sessions-empty">{loaded ? "No recordings yet." : "Loading…"}</p>;
  }
  return (
    <ul className="sess-list">
      {sessions.map((s) =>
        confirmId === s.id ? (
          <li key={s.id}>
            <div className="sess-confirm" role="alertdialog" aria-label="Confirm delete">
              <div className="sess-confirm-text">
                <span className="sess-confirm-title">Delete this recording?</span>
                <span className="sess-confirm-sub">
                  This cannot be undone.
                  {s.sizeBytes != null && ` Frees ${formatBytes(s.sizeBytes)} from this device.`}
                </span>
              </div>
              <div className="sess-confirm-actions">
                <button className="linky" onClick={() => setConfirmId(null)}>
                  Cancel
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    setConfirmId(null);
                    void onDelete(s.id);
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </li>
        ) : (
          <li key={s.id}>
            <div className="sess-row">
              <button
                className={`sess ${s.id === selectedId ? "on" : ""}`}
                onClick={() => onSelect(s.id)}
              >
                <div className="sess-top">
                  <span className="sess-when">{formatWhen(s.startedAt)}</span>
                  <span className="sess-tags">
                    {s.hasSkill && <span className="tag ok">skill</span>}
                    {s.hasAutomation && <span className="tag auto">automation</span>}
                    {!s.hasSkill && !s.hasAutomation && s.analysis && (
                      <span className="tag an">analyzed</span>
                    )}
                    {!s.hasSkill && !s.hasAutomation && !s.analysis && !s.processed && (
                      <span className="tag warn">{s.processing ? "processing" : s.stoppedAt ? "Retry" : "Interrupted"}</span>
                    )}
                    {!s.hasSkill && !s.hasAutomation && !s.analysis && s.processed && (
                      <span className="tag recorded">recorded</span>
                    )}
                  </span>
                </div>
                <div className="sess-intent">
                  {s.analysis
                    ? s.analysis.title?.trim() || shortLabel(s.analysis.intent)
                    : "Not analyzed yet"}
                </div>
                <div className="sess-sub">
                  {s.durationMs != null && <span>{formatDur(s.durationMs)}</span>}
                  {s.sizeBytes != null && (
                    <span
                      className="sess-size"
                      title={`${s.sizeBytes.toLocaleString()} bytes used by this recording`}
                    >
                      {formatBytes(s.sizeBytes)}
                    </span>
                  )}
                  {s.analysis && <span>{s.analysis.stepCount} steps</span>}
                  {s.hasVideo && <span>video</span>}
                  {s.hasAudio && !s.hasNarration && <span>voice pending</span>}
                  {s.hasNarration && <span>voice</span>}
                </div>
              </button>
              <button
                className="sess-del"
                aria-label={`Delete recording from ${formatWhen(s.startedAt)}`}
                title="Delete recording"
                onClick={() => setConfirmId(s.id)}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
                  <path
                    d="M3 4.5h10M6.4 4.5V3.3c0-.44.36-.8.8-.8h1.6c.44 0 .8.36.8.8v1.2M4.7 4.5l.5 8.2c.02.42.37.75.8.75h4c.42 0 .77-.33.8-.75l.5-8.2"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          </li>
        ),
      )}
    </ul>
  );
}

/* --- Analysis workspace --------------------------------------------------- */

const DownloadGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path
      d="M8 2.6v6.2m0 0 2.3-2.3M8 8.8 5.7 6.5"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M3.2 10.4v1.2c0 .6.5 1.1 1.1 1.1h7.4c.6 0 1.1-.5 1.1-1.1v-1.2"
      stroke="currentColor"
      strokeWidth="1.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const SavedGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
    <path
      d="M3.4 8.4 6.3 11.3 12.6 4.8"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Subtle, per-recording "download a debug bundle" affordance shown in the session
 * header. A quiet download icon packages the whole session (private capture data)
 * into a `.zip` the user can hand to us; a privacy-warning modal gates the actual
 * download. It says nothing about where to send the file — that's shared separately.
 */
function DebugDownload({ sessionId }: { sessionId: string }) {
  const [phase, setPhase] = useState<"idle" | "confirm" | "saving" | "saved" | "error">("idle");
  const [errorMsg, setErrorMsg] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  const download = useCallback(async () => {
    setPhase("saving");
    setErrorMsg("");
    const res = await window.skillRecorder.exportDebugBundle(sessionId);
    if (res.ok) setPhase("saved");
    else if (res.canceled) setPhase("idle");
    else {
      setErrorMsg(res.error ?? "Couldn't create the debug bundle.");
      setPhase("error");
    }
  }, [sessionId]);

  // Let the "Saved" acknowledgement fade back to the quiet icon on its own.
  useEffect(() => {
    if (phase !== "saved") return;
    const t = setTimeout(() => setPhase("idle"), 3200);
    return () => clearTimeout(t);
  }, [phase]);

  // While the warning is up, focus it and close on Escape — matching the app's sheets.
  useEffect(() => {
    if (phase !== "confirm") return;
    dialogRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPhase("idle");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  const label =
    phase === "saving"
      ? "Preparing debug bundle…"
      : phase === "saved"
        ? "Debug bundle saved"
        : "Download details for debugging";

  return (
    <div className="debug-dl">
      {phase === "error" && (
        <span className="debug-dl-note" title={errorMsg}>
          Couldn't save
        </span>
      )}
      <button
        className={`debug-dl-icon${phase === "saved" ? " is-saved" : ""}`}
        onClick={() => setPhase("confirm")}
        disabled={phase === "saving"}
        aria-label={label}
        title={label}
      >
        {phase === "saving" ? (
          <span className="spinner" aria-hidden />
        ) : phase === "saved" ? (
          <SavedGlyph />
        ) : (
          <DownloadGlyph />
        )}
      </button>

      {phase === "confirm" && (
        <div className="sheet-backdrop" onClick={() => setPhase("idle")}>
          <div
            ref={dialogRef}
            className="sheet debug-sheet"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="debug-dl-title"
            aria-describedby="debug-dl-desc"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="sheet-head">
              <span className="sheet-icon" aria-hidden>
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
                  <rect
                    x="4.4"
                    y="8.7"
                    width="11.2"
                    height="7.9"
                    rx="1.9"
                    stroke="currentColor"
                    strokeWidth="1.4"
                  />
                  <path
                    d="M6.9 8.7V6.7a3.1 3.1 0 0 1 6.2 0v2"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                  <circle cx="10" cy="12.4" r="1.1" fill="currentColor" />
                </svg>
              </span>
              <h2 id="debug-dl-title">Includes private information</h2>
            </header>

            <p className="sheet-lead" id="debug-dl-desc">
              This bundle is everything captured in this recording — screen video, screenshots,
              visited URLs, clipboard contents, and any voice narration and transcript. Share it
              only with people you trust.
            </p>

            <div className="sheet-actions">
              <button className="linky" onClick={() => setPhase("idle")}>
                Cancel
              </button>
              <button className="record-cta" onClick={() => void download()}>
                Download .zip
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AnalysisWorkspace({
  summary,
  narrationStatus,
  onChanged,
  modelConfigured,
  onConfigureModel,
}: {
  summary: SessionSummary;
  narrationStatus: NarrationStatus | null;
  onChanged: () => void | Promise<void>;
  modelConfigured: boolean;
  onConfigureModel: () => void;
}) {
  const { language } = useLanguage();
  const sessionId = summary.id;
  const voicePending = summary.hasAudio && !summary.hasNarration;
  const voiceLanguage = narrationLanguageLabel(
    summary.narrationLanguage ?? DEFAULT_NARRATION_LANGUAGE,
  );
  const voiceBusy =
    narrationStatus?.activeSessionId === sessionId && narrationStatus.phase !== "idle";
  const voiceError =
    narrationStatus?.activeSessionId == null || narrationStatus.activeSessionId === sessionId
      ? narrationStatus?.error
      : null;
  const voiceStale =
    summary.analysis != null &&
    (summary.narrationSegmentCount ?? 0) > 0 &&
    summary.narrationUpdatedAt != null &&
    (summary.analysis.narrationSourceUpdatedAt == null ||
      summary.narrationUpdatedAt > summary.analysis.narrationSourceUpdatedAt);

  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(!!summary.analyzing);
  useEffect(() => setAnalyzing(!!summary.analyzing), [summary.analyzing]);
  const [statusLine, setStatusLine] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Informational summary of what the on-device scan redacted before sending;
  // set alongside a successful analysis, cleared at the start of the next run.
  const [review, setReview] = useState<SensitiveReport | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftIntent, setDraftIntent] = useState("");
  const [confirmReanalysis, setConfirmReanalysis] = useState(false);
  const [confirmSummaryReanalysis, setConfirmSummaryReanalysis] = useState(false);
  // Directly-editable steps (the source of truth downstream); persisted on a short
  // debounce so typing stays instant. `stepsDirty` gates the persist so seeding from
  // a freshly loaded analysis never writes back.
  const [steps, setSteps] = useState<AnalysisStep[]>([]);
  const stepsDirty = useRef(false);
  const stepsRef = useRef<AnalysisStep[]>([]);
  stepsRef.current = steps;
  // The final stage: pick a target, then build a skill or an automation. A recording
  // that is already exactly one kind opens straight to it; otherwise it opens to the
  // analysis, where "Create…" starts the target picker.
  const initialLaunch: LaunchTarget = summary.analyzing ? "none" :
    summary.hasSkill && !summary.hasAutomation
      ? "skill"
      : summary.hasAutomation && !summary.hasSkill
        ? "automation"
        : "none";
  const [launch, setLaunch] = useState<LaunchTarget>(initialLaunch);
  const [newPlan, setNewPlan] = useState(false);
  const [chosenArch, setChosenArch] = useState<SkillArchitecture>("agent-skill");
  // Set while the user is deliberately canceling, so the aborted run's rejection
  // doesn't surface as an error toast.
  const canceled = useRef(false);

  useEffect(() => {
    let live = true;
    void Promise.all([
      window.skillRecorder.getAnalysis(sessionId),
      window.skillRecorder.getSensitiveReport(sessionId),
    ]).then(([a, r]) => {
      if (!live || stepsDirty.current) return;
      setAnalysis(a);
      setSteps(a?.steps ?? []);
      stepsDirty.current = false;
      // Rehydrate the redaction summary so it survives reopen (only when the session
      // is actually analyzed — never surface a stale report on an un-analyzed one).
      setReview(a ? r : null);
    });
    return () => {
      live = false;
    };
  }, [sessionId, summary.analysis?.revision, summary.analysis?.createdAt]);

  const [saveFailed, setSaveFailed] = useState(false);
  const saveSteps = useCallback(async () => {
    if (!stepsDirty.current) return true;
    const next = stepsRef.current;
    const res = await window.skillRecorder.updateAnalysis({ sessionId, steps: next })
      .catch(() => ({ ok: false, analysis: undefined }));
    if (stepsRef.current !== next) return false;
    if (!res.ok || !res.analysis) {
      setSaveFailed(true);
      return false;
    }
    stepsDirty.current = false;
    setSaveFailed(false);
    setAnalysis(res.analysis);
    void onChanged();
    return true;
  }, [sessionId, onChanged]);

  useEffect(() => {
    if (!stepsDirty.current) return;
    const timer = setTimeout(() => void saveSteps(), 500);
    return () => clearTimeout(timer);
  }, [steps, saveSteps]);
  useEffect(() => () => { if (stepsDirty.current) void saveSteps(); }, [saveSteps]);

  const onStepsChange = useCallback((next: AnalysisStep[]) => {
    stepsDirty.current = true;
    setSteps(next);
  }, []);

  // Single latest status line (no growing log).
  useEffect(() => {
    return window.skillRecorder.onAnalyzeProgress((p: AnalyzeProgress) => {
      if (p.sessionId !== sessionId) return;
      setStatusLine(p.message);
      if (p.phase === "done" || p.phase === "error") setAnalyzing(false);
    });
  }, [sessionId]);

  const run = useCallback(
    async () => {
      if (!(await saveSteps())) return;
      canceled.current = false;
      setEditing(false);
      setConfirmSummaryReanalysis(false);
      setDraftTitle("");
      setDraftIntent("");
      setReview(null);
      setError(null);
      setAnalyzing(true);
      setStatusLine("Starting…");
      const res = await window.skillRecorder.analyze(sessionId, language)
        .catch((cause): import("../common/ipc").AnalyzeResult => ({ ok: false, error: String(cause) }));
      if (res.ok && res.analysis) {
        setAnalysis(res.analysis);
        setSteps(res.analysis.steps);
        stepsDirty.current = false;
        // Non-blocking: analysis already ran. If anything was redacted before it
        // was sent, show an informational summary alongside the result.
        setReview(res.review ?? null);
      } else if (!res.canceled && !canceled.current) setError(res.error ?? "Analysis failed");
      setAnalyzing(false);
      void onChanged();
    },
    [sessionId, language, onChanged, saveSteps],
  );

  const cancel = useCallback(async () => {
    canceled.current = true;
    setStatusLine("Stopping…");
    await window.skillRecorder.cancelAnalysis(sessionId);
  }, [sessionId]);

  const startEdit = useCallback(() => {
    if (!analysis) return;
    setDraftTitle(analysis.title ?? "");
    setDraftIntent(analysis.intent);
    setError(null);
    setEditing(true);
  }, [analysis]);

  const saveEdit = useCallback(async () => {
    const res = await window.skillRecorder.updateAnalysis({
      sessionId,
      title: draftTitle.trim(),
      intent: draftIntent.trim() || undefined,
    });
    if (res.ok && res.analysis) {
      setAnalysis(res.analysis);
      setEditing(false);
    } else {
      setError(res.error ?? "Could not save your changes");
    }
    void onChanged();
  }, [sessionId, draftTitle, draftIntent, onChanged]);

  if (launch === "picker") {
    return (
      <TargetPicker
        onPick={(t) => {
          setNewPlan(true);
          setChosenArch(t.architecture);
          setLaunch(t.kind);
        }}
        onClose={() => setLaunch("none")}
      />
    );
  }

  if (launch === "skill") {
    return (
      <SkillBuilderView
        sessionId={sessionId}
        architecture={chosenArch}
        hasSkill={summary.hasSkill}
        newPlan={newPlan}
        onBack={() => setLaunch("picker")}
        onClose={() => {
          setLaunch("none");
          void onChanged();
        }}
      />
    );
  }

  if (launch === "automation") {
    return (
      <AutomationBuilderView
        sessionId={sessionId}
        architecture={chosenArch}
        hasAutomation={summary.hasAutomation}
        newPlan={newPlan}
        onBack={() => setLaunch("picker")}
        onClose={() => {
          setLaunch("none");
          void onChanged();
        }}
      />
    );
  }

  return (
    <section className="ws">
      <div className="ws-head">
        <div className="ws-titles">
          <span className="eyebrow">Analysis</span>
          <span className="ws-when">{formatWhen(summary.startedAt)}</span>
        </div>
        <DebugDownload sessionId={sessionId} />
      </div>

      <div className="ws-body">
        {voicePending && voiceError && !analyzing && (
          <p className="voice-analysis-note">
            Couldn't transcribe your {voiceLanguage} voice, so this analysis doesn't include it.
            Your audio is saved — analyzing again will retry.
          </p>
        )}

        {voiceStale && !analyzing && (
          <div className="voice-card">
            <div className="voice-card-copy">
              <strong>Voice transcript added after this analysis</strong>
              <span>Re-analyze to include it. This replaces the current summary and any edits.</span>
            </div>
            {confirmReanalysis ? (
              <div className="voice-card-actions">
                <button className="linky" onClick={() => setConfirmReanalysis(false)}>
                  Cancel
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    setConfirmReanalysis(false);
                    void run();
                  }}
                >
                  Replace analysis
                </button>
              </div>
            ) : (
              <button className="secondary" onClick={() => setConfirmReanalysis(true)}>
                Re-analyze with voice
              </button>
            )}
          </div>
        )}

        {summary.captureWarning && <p className="analysis-error" role="alert">
          {language === "zh-CN" ? "录制不完整，请检查保留内容。受影响的部分 " : "Incomplete recording. Check the retained files. Affected parts "}
          {language === "zh-CN" ? summary.captureWarning.replace("video","画面").replace("audio","旁白")
            .replace("events","事件").replace("metadata","录制信息") : summary.captureWarning}
        </p>}
        {saveFailed && <p className="analysis-error" role="alert">
          {language === "zh-CN" ? "步骤未保存，请先重试再离开。" : "Steps not saved. Retry before leaving."}
          <button className="linky" onClick={() => void saveSteps()}>Retry</button></p>}
        {!summary.processed && <div className="ws-note">
          {summary.processing ? "Still processing this recording… try again in a moment."
            : !summary.stoppedAt
              ? (language === "zh-CN" ? "录制中断，可用右上角下载按钮导出保留的原始文件。文件含隐私内容。" : "Recording interrupted. Download the retained files above. They may contain private data.")
              : <button className="secondary" onClick={async () => {
                  setError(null);
                  const result = await window.skillRecorder.retryProcessing(sessionId);
                  if (!result.ok) setError(result.error ?? "Processing failed");
                  void onChanged();
                }}>{language === "zh-CN" ? "重新处理录制" : "Retry processing"}</button>}
        </div>}

        {summary.processed && !analysis && !analyzing && (
          <div className="ws-empty">
            <p className="ws-empty-lead">See what you did in this recording, step by step.</p>
            {modelConfigured ? (
              <button className="record-cta" onClick={() => void run()}>
                Analyze recording
              </button>
            ) : (
              <div className="model-setup-callout">
                <span aria-hidden>✦</span>
                <div><strong>Connect a model before analysis</strong><small>Your recording stays local until you choose Analyze.</small></div>
                <button className="record-cta" onClick={onConfigureModel}>Set up model</button>
              </div>
            )}
            <details className="analyze-disclosure">
              <summary>What gets sent for analysis</summary>
              <p>
                When you choose Analyze, the event timeline (window and document titles, URLs, and
                clipboard previews), plus screen images, narration text, and other content you
                provide, are sent only to the custom endpoint you configured.{" "}
                <span className="cloud-analysis-caution">
                  Do not analyze a recording that may contain passwords, access tokens, API keys,
                  credentials, secrets, or other sensitive or confidential information.
                </span>{" "}
                By default, before anything is sent, this computer hides sensitive details like
                passwords, keys, emails, and card or ID numbers from the text and your screen
                images. You can turn this off in What&apos;s recorded for more accurate analysis. It
                can miss things, so it is a safety net, not a guarantee.
              </p>
            </details>
            {voicePending && (
              <p className="voice-analysis-note">
                {narrationStatus?.model === "ready"
                  ? `Your ${voiceLanguage} voice is transcribed in the same language first, then analyzed.`
                  : `Your ${voiceLanguage} voice is transcribed in the same language first, then analyzed. The first run downloads a ${NARRATION_MODEL_DOWNLOAD_LABEL} voice model once.`}
              </p>
            )}
          </div>
        )}

        {summary.processed && review && !analyzing && (
          <SensitiveReview report={review} onDismiss={() => setReview(null)} />
        )}

        {analyzing && (
          <div className="status-line">
            <span className="spinner" />
            <span className="status-text">
              {voiceBusy ? narrationWorkLabel(narrationStatus, language) : statusLine || "Working…"}
            </span>
            <button className="linky status-cancel" onClick={cancel}>
              Cancel
            </button>
          </div>
        )}

        {analyzing && narrationStatus?.phase === "downloading" && (
          <p className="voice-analysis-note">
            First analysis downloads the ~250 MB voice model once — later runs skip this.
          </p>
        )}

        {error && <AnalysisError error={error} />}

        {analysis && !analyzing && (
          <div className="ws-read">
            <div className="summary">
              <div className="summary-head">
                <span className="eyebrow">What you did</span>
                {!editing && (
                  <div className="summary-actions">
                    {confirmSummaryReanalysis ? (
                      <>
                        <button className="linky" onClick={() => setConfirmSummaryReanalysis(false)}>
                          Cancel
                        </button>
                        <button className="secondary" onClick={() => void run()}>
                          Replace analysis
                        </button>
                      </>
                    ) : (
                      <button
                        className="linky"
                        onClick={() => setConfirmSummaryReanalysis(true)}
                        title="Replaces this analysis and any edits using the current interface language"
                      >
                        {language === "zh-CN" ? "重新生成中文分析" : "Re-analyze in English"}
                      </button>
                    )}
                    <button className="linky" onClick={startEdit}>
                      Edit
                    </button>
                  </div>
                )}
              </div>

              {editing ? (
                <div className="summary-edit">
                  <label className="edit-field">
                    <span className="edit-label">Name</span>
                    <input
                      className="edit-title"
                      value={draftTitle}
                      placeholder="Short name, e.g. Research habit articles"
                      autoFocus
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void saveEdit();
                        } else if (e.key === "Escape") setEditing(false);
                      }}
                    />
                    <span className="edit-hint">Appears in your sessions list</span>
                  </label>
                  <label className="edit-field">
                    <span className="edit-label">Goal</span>
                    <textarea
                      className="edit-intent"
                      value={draftIntent}
                      placeholder="One sentence: what were you trying to do?"
                      onChange={(e) => setDraftIntent(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditing(false);
                      }}
                    />
                  </label>
                  <div className="edit-actions">
                    <button className="linky" onClick={() => setEditing(false)}>
                      Cancel
                    </button>
                    <button className="secondary" onClick={() => void saveEdit()}>
                      Save
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <h2 className="summary-text">{analysis.intent}</h2>
                  {analysis.intentRationale && (
                    <p className="summary-why">{analysis.intentRationale}</p>
                  )}
                </>
              )}
            </div>

            <div className="story-edit">
              <div className="summary-head">
                <span className="eyebrow">Steps</span>
                <span className="edit-hint">Click any step to edit · reorder, add or remove — saved automatically</span>
              </div>
              <AnalysisStepTiles steps={steps} onChange={onStepsChange} />
            </div>
          </div>
        )}
      </div>

      {analysis && !analyzing && !editing && (
        <div className="ws-foot">
          <span className="foot-status">{launchFootStatus(summary, language)}</span>
          <div className="ws-foot-actions">
            {summary.hasSkill && (
              <button className="secondary" onClick={() => { setNewPlan(false); setLaunch("skill"); }} title="Open the skill built from this recording">
                Open skill →
              </button>
            )}
            {summary.hasAutomation && (
              <button
                className="secondary"
                onClick={() => { setNewPlan(false); setLaunch("automation"); }}
                title="Open the scheduled Skill built from this recording"
              >
                Open scheduled Skill →
              </button>
            )}
            <button
              className="record-cta"
              onClick={async () => { if (await saveSteps()) setLaunch("picker"); }}
              title="Turn this recording into a reusable Skill"
            >
              {summary.hasSkill || summary.hasAutomation ? "Create another Skill →" : "Create Skill"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function narrationWorkLabel(status: NarrationStatus | null, language: "en" | "zh-CN"): string {
  if (!status) return language === "zh-CN" ? "处理中…" : "Working…";
  if (status.phase === "transcribing") return language === "zh-CN" ? "正在转写语音…" : "Transcribing voice…";
  if (status.phase === "loading") return language === "zh-CN" ? "正在准备语音模型…" : "Preparing voice model…";
  if (status.phase === "downloading") {
    return status.progress == null
      ? language === "zh-CN" ? "正在下载语音模型…" : "Downloading voice model…"
      : language === "zh-CN" ? `正在下载语音模型… ${status.progress}%` : `Downloading voice model… ${status.progress}%`;
  }
  return language === "zh-CN" ? "处理中…" : "Working…";
}
