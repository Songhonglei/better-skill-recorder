import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AutomationBuildProgress, SessionSummary, SkillBuildProgress, SkillExportMode, SkillPackageSummary, SkillPlacement } from "../common/ipc";
import { buildTargetFor, normalizeSkillPlanTerminology, type BuildTarget, type BuiltSkill, type SkillArchitecture, type SkillPlan } from "../common/skill";
import type { AutomationPlan, BuiltAutomation } from "../common/automation";
import { AutomationStepTiles, EditableText, ScheduleEditor, SkillStepTiles } from "./plan-edit";
import { skillPlacementModel, skillTargetFor } from "./skill-placement";
import { useLanguage } from "./i18n";
import { AnalysisError } from "./AnalysisError";

/* --- Final stage: target picker + builders -------------------------------- */

/** Which final-stage surface the analysis workspace is showing. */
export type LaunchTarget = "none" | "picker" | "skill" | "automation";

export function launchFootStatus(summary: SessionSummary, language: "en" | "zh-CN"): string {
  if (summary.hasSkill && summary.hasAutomation) return language === "zh-CN" ? "两种 Skill 均已创建" : "Both Skill types created";
  if (summary.hasSkill) return language === "zh-CN" ? "Skill 已创建" : "Skill created";
  if (summary.hasAutomation) return language === "zh-CN" ? "定时 Skill 已创建" : "Scheduled Skill created";
  return "";
}

const CREATION_TARGETS: readonly BuildTarget[] = [
  buildTargetFor("agent-skill", "skill"),
  buildTargetFor("scout", "automation"),
];

function creationTargetCopy(
  target: BuildTarget,
  language: "en" | "zh-CN",
): { label: string; note: string } {
  if (target.kind === "skill") {
    return language === "zh-CN"
      ? { label: "按需调用的 Skill", note: "需要时由智能体调用，适合可重复执行的任务" }
      : { label: "On-demand Skill", note: "Called by an agent when needed for a repeatable task" };
  }
  return language === "zh-CN"
    ? { label: "定时 / 自动触发的 Skill", note: "按计划运行，或由触发条件自动启动" }
    : { label: "Scheduled / triggered Skill", note: "Runs on a schedule or starts automatically from a trigger" };
}

function BuildFlowFooter({
  onCancel,
  onPrevious,
  cancelLabel = "Cancel",
  status = "",
  children,
}: {
  onCancel: () => void;
  onPrevious?: () => void;
  cancelLabel?: "Cancel" | "Close";
  status?: string;
  children?: ReactNode;
}) {
  return (
    <div className="ws-foot build-flow-foot">
      <div className="build-flow-exit">
        <button className="ghost" onClick={onCancel}>{cancelLabel}</button>
        {status && <span className="foot-status">{status}</span>}
      </div>
      <div className="ws-foot-actions">
        {onPrevious && (
          <button className="ghost build-previous" onClick={onPrevious}>
            <span aria-hidden>←</span>
            <span>Previous</span>
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

/** "What do you want to build?" — presents the two user-facing Skill modes. */
export function TargetPicker({
  onPick,
  onClose,
}: {
  onPick: (target: BuildTarget) => void;
  onClose: () => void;
}) {
  const { language } = useLanguage();
  return (
    <section className="ws ws-build">
      <div className="ws-body">
        <div className="sb-arch">
          <p className="sb-lead">What do you want to build from this recording?</p>
          <div className="arch-grid creation-kind-grid">
            {CREATION_TARGETS.map((t) => {
              const copy = creationTargetCopy(t, language);
              return <button
                key={`${t.kind}:${t.architecture}`}
                className="arch-card creation-kind-card"
                onClick={() => onPick(t)}
              >
                <span className="creation-kind-mark" aria-hidden>{t.kind === "skill" ? "01" : "02"}</span>
                <span className="arch-name">{copy.label}</span>
                <span className="arch-note">{copy.note}</span>
              </button>;
            })}
          </div>
        </div>
      </div>
      <BuildFlowFooter onCancel={onClose} onPrevious={onClose} />
    </section>
  );
}

/* --- Skill builder ------------------------------------------------------- */

type BuildPhase = "loading" | "ready" | "planning" | "plan" | "creating" | "done";

function SkillExportSheet({
  mode,
  busy,
  onModeChange,
  onCancel,
  onExport,
}: {
  mode: SkillExportMode;
  busy: boolean;
  onModeChange: (mode: SkillExportMode) => void;
  onCancel: () => void;
  onExport: () => void;
}) {
  const { language } = useLanguage();
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  const choices: Array<{
    mode: SkillExportMode;
    title: string;
    note: string;
    badge?: string;
  }> = language === "zh-CN"
    ? [
        {
          mode: "share",
          title: "给其他人用",
          note: "不包含敏感信息和本地配置",
          badge: "推荐",
        },
        {
          mode: "personal",
          title: "只给自己用",
          note: "包含敏感信息和本地配置，请勿分享",
        },
      ]
    : [
        {
          mode: "share",
          title: "For other people",
          note: "Excludes sensitive information and local configuration",
          badge: "Recommended",
        },
        {
          mode: "personal",
          title: "Only for me",
          note: "Includes sensitive information and local configuration — do not share",
        },
      ];

  return (
    <div className="sheet-backdrop" onClick={busy ? undefined : onCancel}>
      <div
        ref={dialogRef}
        className="sheet skill-export-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="skill-export-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sheet-head">
          <span className="sheet-icon" aria-hidden>⇧</span>
          <h2 id="skill-export-title">{language === "zh-CN" ? "导出 Skill" : "Export Skill"}</h2>
        </header>
        <p className="sheet-lead">
          {language === "zh-CN" ? "选择这个 Skill 包的使用方式" : "Choose how this Skill package will be used"}
        </p>
        <div className="skill-export-options" role="radiogroup">
          {choices.map((choice) => (
            <button
              key={choice.mode}
              type="button"
              className={`skill-export-option${mode === choice.mode ? " is-selected" : ""}${choice.mode === "personal" ? " is-private" : ""}`}
              role="radio"
              aria-checked={mode === choice.mode}
              disabled={busy}
              onClick={() => onModeChange(choice.mode)}
            >
              <span className="skill-export-radio" aria-hidden />
              <span className="skill-export-copy">
                <strong>{choice.title}</strong>
                <span>{choice.note}</span>
              </span>
              {choice.badge && <span className="skill-export-badge">{choice.badge}</span>}
            </button>
          ))}
        </div>
        <div className="sheet-actions">
          <button className="ghost" disabled={busy} onClick={onCancel}>
            {language === "zh-CN" ? "取消" : "Cancel"}
          </button>
          <button className="record-cta" disabled={busy} onClick={onExport}>
            {busy
              ? language === "zh-CN" ? "正在导出…" : "Exporting…"
              : language === "zh-CN" ? "导出" : "Export"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SkillBuilderView({
  sessionId,
  architecture: initialArch,
  hasSkill,
  newPlan,
  onBack,
  onClose,
}: {
  sessionId: string;
  architecture: SkillArchitecture;
  hasSkill: boolean;
  newPlan: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const { language } = useLanguage();
  const defaultPlacementFor = useCallback(
    (architecture: SkillArchitecture): SkillPlacement =>
      skillPlacementModel(skillTargetFor(architecture)).defaultPlacement,
    [],
  );
  // If this recording is already a skill, hold on a spinner until we've loaded it,
  // so we never flash the planning state before jumping to the skill.
  const [phase, setPhase] = useState<BuildPhase>(!newPlan && hasSkill ? "loading" : "ready");
  const [architecture, setArchitecture] = useState<SkillArchitecture>(initialArch);
  const [plan, setPlan] = useState<SkillPlan | null>(null);
  const [statusLine, setStatusLine] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [exportedPath, setExportedPath] = useState("");
  const [builtName, setBuiltName] = useState("");
  const [skillPackage, setSkillPackage] = useState<SkillPackageSummary | null>(null);
  const [exportMode, setExportMode] = useState<SkillExportMode>("share");
  const [showExportSheet, setShowExportSheet] = useState(false);
  const [exportingPackage, setExportingPackage] = useState(false);
  const canceled = useRef(false);
  const inFlight = useRef(false);
  const [placement, setPlacement] = useState<SkillPlacement>(() => defaultPlacementFor(initialArch));
  const placementModel = useMemo(() => skillPlacementModel(skillTargetFor(architecture)), [architecture]);

  const updatePlan = useCallback((part: Partial<SkillPlan>) => {
    setPlan((prev) => (prev ? { ...prev, ...part } : prev));
  }, []);

  // Leaving the builder (session switch or Close) discards an in-progress plan —
  // we don't save drafts — so stop any run that's still going in the background.
  useEffect(() => {
    return () => {
      if (inFlight.current) void window.skillRecorder.cancelSkill(sessionId);
    };
  }, [sessionId]);

  // Reopen straight to the exported state if this recording already has a skill.
  useEffect(() => {
    let live = true;
    if (newPlan) return;
    void window.skillRecorder.getSkill(sessionId).then((s: BuiltSkill | null) => {
      if (!live) return;
      if (s?.exportedPath) {
        setBuiltName(s.name);
        setExportedPath(s.exportedPath);
        setArchitecture(s.architecture);
        // We don't persist how it was placed, so reopening infers the architecture's
        // current default placement from the manifest.
        setPlacement(defaultPlacementFor(s.architecture));
        if (s.plan) setPlan(normalizeSkillPlanTerminology(s.plan));
        setPhase("done");
      } else if (hasSkill) {
        // We expected a skill but couldn't load it; fall back to the ready screen.
        setPhase("ready");
      }
    });
    return () => {
      live = false;
    };
  }, [sessionId, newPlan, hasSkill, defaultPlacementFor]);

  useEffect(() => {
    return window.skillRecorder.onSkillProgress((p: SkillBuildProgress) => {
      if (p.sessionId === sessionId) setStatusLine(p.message);
    });
  }, [sessionId]);

  const runPlan = useCallback(async () => {
    canceled.current = false;
    inFlight.current = true;
    setError(null);
    setStatusLine("Planning the skill…");
    setPhase("planning");
    const res = await window.skillRecorder.buildSkill({ sessionId, architecture, language });
    inFlight.current = false;
    if (res.ok && res.plan) {
      setPlan(normalizeSkillPlanTerminology(res.plan));
      setPhase("plan");
    } else if (!canceled.current) {
      setError(res.error ?? "Planning failed");
      setPhase("ready");
    }
  }, [sessionId, architecture, language]);

  const place = useCallback(
    async (which: SkillPlacement) => {
      if (!plan) return;
      canceled.current = false;
      inFlight.current = true;
      setError(null);
      setStatusLine(which === "export" ? "Generating the Skill…" : "Writing the Skill…");
      setPhase("creating");
      const res = await window.skillRecorder.createSkill(sessionId, plan, which);
      inFlight.current = false;
      if (res.ok && res.skill) {
        setBuiltName(res.skill.name);
        setExportedPath(res.path ?? res.skill.exportedPath ?? "");
        setPlacement(res.placement ?? which);
        setSkillPackage(null);
        setPhase("done");
      } else if (res.canceled) {
        // Preserve compatibility with a canceled placement from older main-process builds.
        setPhase("plan");
      } else if (!canceled.current) {
        setError(res.error ?? "Could not create the skill");
        setPhase("plan");
      }
    },
    [sessionId, plan],
  );

  const exportPackage = useCallback(async () => {
    setExportingPackage(true);
    setError(null);
    const res = await window.skillRecorder.exportSkillPackage(sessionId, exportMode, language);
    setExportingPackage(false);
    if (res.ok && res.package) {
      setSkillPackage(res.package);
      setShowExportSheet(false);
      return;
    }
    if (!res.canceled) setError(res.error ?? "Could not export the Skill package");
  }, [sessionId, exportMode, language]);

  const cancelRun = useCallback(async () => {
    canceled.current = true;
    inFlight.current = false;
    setStatusLine("Stopping…");
    await window.skillRecorder.cancelSkill(sessionId);
    setPhase(plan ? "plan" : "ready");
  }, [sessionId, plan]);

  const busy = phase === "planning" || phase === "creating";

  const cancelFlow = useCallback(async () => {
    if (busy) await cancelRun();
    onClose();
  }, [busy, cancelRun, onClose]);

  const goPrevious = useCallback(() => {
    if (phase === "plan") {
      setPhase("ready");
      return;
    }
    if (phase === "done") {
      setPhase(plan ? "plan" : "ready");
      return;
    }
    onBack();
  }, [phase, plan, onBack]);

  return (
    <section className="ws ws-build">
      <div className="ws-body">
        {newPlan && hasSkill && phase !== "done" && <p className="ws-note">
          {language === "zh-CN" ? "生成后将替换这条录制的同类结果，请先备份旧版。" : "Generating replaces the previous result of this type. Back it up first."}
        </p>}
        {error && <AnalysisError error={error} />}

        {phase === "loading" && (
          <div className="status-line">
            <span className="spinner" />
            <span className="status-text">Opening the skill…</span>
          </div>
        )}

        {phase === "ready" && (
          <div className="sb-arch">
            <p className="sb-lead">
              {language === "zh-CN"
                ? "根据这条录制构建按需调用的 Skill"
                : "Build an on-demand Skill from this recording"}
            </p>
          </div>
        )}

        {busy && (
          <div className="status-line">
            <span className="spinner" />
            <span className="status-text">{statusLine || "Working…"}</span>
          </div>
        )}

        {phase === "plan" && plan && (
          <div className="sb-plan">
            <div className="sb-planhead">
              <EditableText
                as="div"
                className="sb-title ed-title"
                value={plan.title}
                placeholder="Skill title"
                ariaLabel="Skill title"
                onChange={(v) => updatePlan({ title: v })}
              />
              <code className="sb-slug">{plan.name}</code>
            </div>
            <EditableText
              as="p"
              multiline
              className="sb-desc ed-desc"
              value={plan.description}
              placeholder="One-line description of what this skill does"
              ariaLabel="Skill description"
              onChange={(v) => updatePlan({ description: v })}
            />

            <div className="sb-sec">
              <span className="eyebrow">What the skill will do</span>
              <p className="sb-refine-hint">
                Click any step to edit, or a highlighted value to change it. Reorder, add or remove as needed
              </p>
              <SkillStepTiles
                steps={plan.steps}
                onChange={(steps) => updatePlan({ steps })}
                values={plan.values}
                onChangeValues={(values) => updatePlan({ values })}
              />
            </div>
          </div>
        )}

        {phase === "done" && (
          <div className="sb-done">
            <div className="sb-check" aria-hidden>
              ✓
            </div>
            <h2 className="sb-title">
              {placement === "install"
                ? language === "zh-CN" ? "Skill 已添加" : "Skill added"
                : language === "zh-CN" ? "Skill 已生成" : "Skill generated"}
            </h2>
            <p>
              <code className="sb-slug">{builtName}</code>{" "}
              {placement === "install"
                ? language === "zh-CN"
                  ? "已添加到目标 Skill 目录，会自动加载"
                  : "is in the target Skill directory and loads automatically"
                : language === "zh-CN"
                  ? "已生成，可以选择分享版或个人版导出"
                  : "is ready to export as a share-safe or personal package"}
            </p>
            {skillPackage && (
              <div className="skill-package-ready" role="status">
                <span aria-hidden>✓</span>
                <p>
                  {skillPackage.warnings.length > 0 && <span role="alert">{language === "zh-CN"
                    ? "请重点核对短值、数字和运行环境。" : skillPackage.warnings.join(" ")}</span>}
                  <strong>
                    {language === "zh-CN"
                      ? skillPackage.mode === "share" ? "分享版 Skill 已导出" : "个人版 Skill 已导出"
                      : skillPackage.mode === "share" ? "Share-safe Skill exported" : "Personal Skill exported"}
                  </strong>
                  {language === "zh-CN"
                    ? skillPackage.mode === "share"
                      ? "已处理识别到的敏感信息，分享前请检查内容"
                      : "保留了敏感信息和本地配置，请仅限自己使用"
                    : skillPackage.mode === "share"
                      ? "Review the exported files before sharing"
                      : "Sensitive information and local configuration are included; keep it private"}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      <BuildFlowFooter
        onCancel={() => void cancelFlow()}
        onPrevious={busy ? () => void cancelRun() : goPrevious}
        cancelLabel={phase === "done" ? "Close" : "Cancel"}
        status={phase === "done" ? (language === "zh-CN" ? "Skill 已创建" : "Skill created") : ""}
      >
        {phase === "ready" && (
          <button className="record-cta" onClick={() => void runPlan()}>
            {language === "zh-CN" ? "规划 Skill →" : "Plan the Skill →"}
          </button>
        )}
        {phase === "plan" && plan && (
          <>
            {builtName ? (
              <>
                <button className="ghost" onClick={() => setPhase("done")}>
                  {language === "zh-CN" ? "查看 Skill" : "View Skill"}
                </button>
                <button className="record-cta" onClick={() => void place(placement)}>
                  {language === "zh-CN" ? "重新创建 Skill" : "Recreate Skill"}
                </button>
              </>
            ) : placementModel.actions.map((action) => (
                <button
                  key={action.placement}
                  className={action.primary ? "record-cta" : "ghost"}
                  onClick={() => void place(action.placement)}
                  title={language === "zh-CN"
                    ? action.placement === "install"
                      ? `添加到 ${skillTargetFor(architecture).installTargetLabel} 并自动加载`
                      : "生成 Skill，完成后再选择导出方式"
                    : action.title}
                >
                  {language === "zh-CN"
                    ? action.placement === "install"
                      ? `添加到 ${skillTargetFor(architecture).installTargetLabel}`
                      : action.primary ? "生成 Skill" : "生成"
                    : action.label}
                </button>
              ))}
          </>
        )}
        {phase === "done" && (
          <>
            {exportedPath && (
              <button className="ghost" onClick={() => void window.skillRecorder.revealSkill(sessionId)}>
                {language === "zh-CN" ? "查看 Skill" : "View Skill"}
              </button>
            )}
            {skillPackage ? (
              <button className="record-cta" onClick={() => void window.skillRecorder.revealSkillPackage(sessionId)}>
                {language === "zh-CN" ? "查看 Skill 包" : "View Skill package"}
              </button>
            ) : (
              <button
                className="record-cta"
                onClick={() => setShowExportSheet(true)}
              >
                {language === "zh-CN" ? "导出 Skill" : "Export Skill"}
              </button>
            )}
          </>
        )}
      </BuildFlowFooter>
      {showExportSheet && (
        <SkillExportSheet
          mode={exportMode}
          busy={exportingPackage}
          onModeChange={setExportMode}
          onCancel={() => setShowExportSheet(false)}
          onExport={() => void exportPackage()}
        />
      )}
    </section>
  );
}

/* --- Automation builder --------------------------------------------------- */

export function AutomationBuilderView({
  sessionId,
  architecture: initialArch,
  hasAutomation,
  newPlan,
  onBack,
  onClose,
}: {
  sessionId: string;
  architecture: SkillArchitecture;
  hasAutomation: boolean;
  newPlan: boolean;
  onBack: () => void;
  onClose: () => void;
}) {
  const { language } = useLanguage();
  const [phase, setPhase] = useState<BuildPhase>(!newPlan && hasAutomation ? "loading" : "ready");
  const [architecture, setArchitecture] = useState<SkillArchitecture>(initialArch);
  const [plan, setPlan] = useState<AutomationPlan | null>(null);
  const [statusLine, setStatusLine] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [exportedPath, setExportedPath] = useState("");
  const [builtName, setBuiltName] = useState("");
  const canceled = useRef(false);
  const inFlight = useRef(false);
  const updatePlan = useCallback((part: Partial<AutomationPlan>) => {
    setPlan((prev) => (prev ? { ...prev, ...part } : prev));
  }, []);

  useEffect(() => {
    return () => {
      if (inFlight.current) void window.skillRecorder.cancelAutomation(sessionId);
    };
  }, [sessionId]);

  // Reopen straight to the exported state if this recording already has one.
  useEffect(() => {
    let live = true;
    if (newPlan) return;
    void window.skillRecorder.getAutomation(sessionId).then((a: BuiltAutomation | null) => {
      if (!live) return;
      if (a?.exportedPath) {
        setBuiltName(a.name);
        setExportedPath(a.exportedPath);
        setArchitecture(a.architecture);
        if (a.plan) setPlan(a.plan);
        setPhase("done");
      } else if (hasAutomation) {
        setPhase("ready");
      }
    });
    return () => {
      live = false;
    };
  }, [sessionId, newPlan, hasAutomation]);

  useEffect(() => {
    return window.skillRecorder.onAutomationProgress((p: AutomationBuildProgress) => {
      if (p.sessionId === sessionId) setStatusLine(p.message);
    });
  }, [sessionId]);

  const runPlan = useCallback(async () => {
    canceled.current = false;
    inFlight.current = true;
    setError(null);
    setStatusLine("Planning the automation…");
    setPhase("planning");
    const res = await window.skillRecorder.buildAutomation({ sessionId, architecture, language });
    inFlight.current = false;
    if (res.ok && res.plan) {
      setPlan(res.plan);
      setPhase("plan");
    } else if (!canceled.current) {
      setError(res.error ?? "Planning failed");
      setPhase("ready");
    }
  }, [sessionId, architecture, language]);

  const create = useCallback(async () => {
    if (!plan) return;
    canceled.current = false;
    inFlight.current = true;
    setError(null);
    setStatusLine("Writing the automation…");
    setPhase("creating");
    const res = await window.skillRecorder.createAutomation(sessionId, plan);
    inFlight.current = false;
    if (res.ok && res.automation) {
      setBuiltName(res.automation.name);
      setExportedPath(res.path ?? res.automation.exportedPath ?? "");
      setPhase("done");
    } else if (!canceled.current) {
      setError(res.error ?? "Could not create the automation");
      setPhase("plan");
    }
  }, [sessionId, plan]);

  const cancelRun = useCallback(async () => {
    canceled.current = true;
    inFlight.current = false;
    setStatusLine("Stopping…");
    await window.skillRecorder.cancelAutomation(sessionId);
    setPhase(plan ? "plan" : "ready");
  }, [sessionId, plan]);

  const busy = phase === "planning" || phase === "creating";

  const cancelFlow = useCallback(async () => {
    if (busy) await cancelRun();
    onClose();
  }, [busy, cancelRun, onClose]);

  const goPrevious = useCallback(() => {
    if (phase === "plan") {
      setPhase("ready");
      return;
    }
    if (phase === "done") {
      setPhase(plan ? "plan" : "ready");
      return;
    }
    onBack();
  }, [phase, plan, onBack]);

  return (
    <section className="ws ws-build">
      <div className="ws-body">
        {newPlan && hasAutomation && phase !== "done" && <p className="ws-note">
          {language === "zh-CN" ? "生成后将替换这条录制的同类结果，请先备份旧版。" : "Generating replaces the previous result of this type. Back it up first."}
        </p>}
        {error && <AnalysisError error={error} />}

        {phase === "loading" && (
          <div className="status-line">
            <span className="spinner" />
            <span className="status-text">Opening the automation…</span>
          </div>
        )}

        {phase === "ready" && (
          <div className="sb-arch">
            <p className="sb-lead">
              {language === "zh-CN"
                ? "根据这条录制构建定时 / 自动触发的 Skill"
                : "Build a scheduled or automatically triggered Skill from this recording"}
            </p>
          </div>
        )}

        {busy && (
          <div className="status-line">
            <span className="spinner" />
            <span className="status-text">{statusLine || "Working…"}</span>
          </div>
        )}

        {phase === "plan" && plan && (
          <div className="sb-plan">
            <div className="sb-planhead">
              <EditableText
                as="div"
                className="sb-title ed-title"
                value={plan.title}
                placeholder="Automation title"
                ariaLabel="Automation title"
                onChange={(v) => updatePlan({ title: v })}
              />
              <code className="sb-slug">{plan.name}</code>
            </div>
            <EditableText
              as="p"
              multiline
              className="sb-desc ed-desc"
              value={plan.description}
              placeholder="One-line description of what this automation does"
              ariaLabel="Automation description"
              onChange={(v) => updatePlan({ description: v })}
            />

            <div className="sb-sec">
              <span className="eyebrow">When it runs</span>
              <p className="sb-refine-hint">
                A recording has no schedule of its own — set when this automation should run
              </p>
              <ScheduleEditor
                schedule={plan.trigger.schedule}
                onChange={(schedule) => updatePlan({ trigger: { ...plan.trigger, schedule } })}
              />
              {plan.trigger.type === "condition" && plan.trigger.condition && (
                <span className="trigger-cond">Only when: {plan.trigger.condition}</span>
              )}
            </div>

            <div className="sb-sec">
              <span className="eyebrow">What the scheduled Skill will do</span>
              <p className="sb-refine-hint">
                Click any step to edit, or a highlighted value to change it. Reorder, add or remove as needed
              </p>
              <AutomationStepTiles
                steps={plan.steps}
                onChange={(steps) => updatePlan({ steps })}
                values={plan.values}
                onChangeValues={(values) => updatePlan({ values })}
              />
            </div>
          </div>
        )}

        {phase === "done" && (
          <div className="sb-done">
            <div className="sb-check" aria-hidden>
              ✓
            </div>
            <h2 className="sb-title">Scheduled Skill ready</h2>
            <p>
              <code className="sb-slug">{builtName}</code>{" "}
              {language === "zh-CN"
                ? "已生成，可在支持定时或触发器的智能体中导入"
                : "is ready to import into agents that support schedules or triggers"}
            </p>
          </div>
        )}
      </div>

      <BuildFlowFooter
        onCancel={() => void cancelFlow()}
        onPrevious={busy ? () => void cancelRun() : goPrevious}
        cancelLabel={phase === "done" ? "Close" : "Cancel"}
        status={phase === "done" ? (language === "zh-CN" ? "定时 Skill 已创建" : "Scheduled Skill created") : ""}
      >
        {phase === "ready" && (
          <button className="record-cta" onClick={() => void runPlan()}>
            {language === "zh-CN" ? "规划 Skill →" : "Plan the Skill →"}
          </button>
        )}
        {phase === "plan" && plan && (
          <button
            className="record-cta"
            onClick={() => void create()}
            title="Create the scheduled Skill bundle"
          >
            Create scheduled Skill
          </button>
        )}
        {phase === "done" && exportedPath && (
          <button
            className="record-cta"
            onClick={() => void window.skillRecorder.revealAutomation(sessionId)}
          >
            {language === "zh-CN" ? "查看 Skill 包" : "View Skill package"}
          </button>
        )}
      </BuildFlowFooter>
    </section>
  );
}
