import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, chmodSync, readFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { IPC } from "../common/ipc";
import { applicationIpc } from "./trusted-ipc";
import { registerIpc } from "./ipc";
import { Describer } from "./describer/describer";
import { SkillBuilder } from "./skillbuilder/builder";
import { AutomationBuilder } from "./automationbuilder/builder";
import { OpenAICompatibleRuntime } from "./agent-runtime/openai-compatible-runtime";
import { testAgentConfiguration } from "./agent-runtime/probe";
import { restoreSettings } from "./app-settings";
import { processSession } from "./pipeline";
import { sessionCounts } from "./sessions";

function response(...names: string[]) {
  return Response.json({ choices: [{ message: { role: "assistant", content: null,
    tool_calls: names.map((name, i) => ({ id: "t" + i, type: "function",
      function: { name, arguments: JSON.stringify({ title: "Task", intent: "Work", steps: [] }) } })) } }] });
}

test("only an accepted second request with an image can pass the visual probe", async t => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const config = { provider: "openai-compatible" as const, baseUrl: "https://example.test", model: "mock", supportsVision: true };
  const done = "provider_probe_done", image = "provider_probe_image";
  for (const calls of [[done], [image, done]]) {
    globalThis.fetch = async () => response(...calls);
    await assert.rejects(testAgentConfiguration(config));
  }
  let count = 0;
  globalThis.fetch = async (_, init) => {
    if (!count++) return response(image);
    assert.match(String(init?.body), /data:image\/png/);
    return response(done);
  };
  await testAgentConfiguration(config);
  assert.equal(count, 2);
});

test("invalid settings cannot shorten retention", () => {
  assert.equal(restoreSettings({maximumAudioMB:0, recordingRetentionDays:365}).recordingRetentionDays, 365);
  assert.equal(restoreSettings({recordingRetentionDays:-1}).retentionPaused, true);
  assert.equal(restoreSettings({}).retentionPaused, true);
});

test("cancel before send, protect both builders, and surface failed saves", async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "bsr-regression-"));
  const original = applicationIpc.handle;
  const previous = process.env.SKILL_RECORDER_SESSIONS_DIR;
  process.env.SKILL_RECORDER_SESSIONS_DIR = root;
  t.after(() => {
    applicationIpc.handle = original;
    if (previous) process.env.SKILL_RECORDER_SESSIONS_DIR = previous;
    else delete process.env.SKILL_RECORDER_SESSIONS_DIR;
    rmSync(root, {recursive:true, force:true});
  });
  const id = "case1", dir = path.join(root,id);
  mkdirSync(dir);
  const email = "example42@example.com";
  writeFileSync(path.join(dir,"session.json"), JSON.stringify({id,startedAt:100,stoppedAt:10000,platform:"darwin",appVersion:"test"}));
  writeFileSync(path.join(dir,"events.jsonl"), JSON.stringify({seq:0,t:20,epoch:120,type:"app.activate",source:"test",payload:{app:"Browser",title:"Inbox "+email}}));
  assert.equal((await sessionCounts()).pending, 0);
  await processSession(dir);
  assert.equal((await sessionCounts()).pending, 1);
  const bodies: string[] = [];
  function runtime() {
    let first = true;
    return new OpenAICompatibleRuntime({baseUrl:"https://example.test",model:"mock",supportsVision:false,protectionEnabled:()=>true},
      async (_,init) => {
        bodies.push(String(init?.body));
        if (first) { first=false; return response("get_timeline"); }
        return response("submit_analysis");
      });
  }
  const describer = new Describer(()=>{},runtime());
  const skill = new SkillBuilder(()=>{},runtime());
  const automation = new AutomationBuilder(()=>{},runtime());
  t.after(async () => { await Promise.all([describer.dispose(),skill.dispose(),automation.dispose()]); });
  const handlers = new Map<string, (...args: unknown[]) => any>();
  applicationIpc.handle = (channel, handler) => { handlers.set(channel, (...args) => handler({} as never, ...args)); };
  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { resolve, promise };
  };
  const entered = deferred(), gate = deferred();
  registerIpc({isProcessing:()=>false} as never, describer, skill, automation, {
    ensureTranscribedForAnalysis: async () => { entered.resolve(); await gate.promise; },
  } as never, {} as never, {} as never, {
    isAdvancedEnabled:()=>true, ensureReady:async()=>false, getOcr:()=>null,
  } as never, ()=>false, async()=>{});
  const run = handlers.get(IPC.analyze)!(id);
  await entered.promise;
  assert.equal((await handlers.get(IPC.listSessions)!())[0].analyzing, true);
  await handlers.get(IPC.cancelAnalysis)!(id);
  gate.resolve();
  assert.equal((await run).canceled,true);
  assert.equal(bodies.length,0);
  rmSync(path.join(dir,"events.jsonl")); // only the persisted timeline remains
  assert.equal((await handlers.get(IPC.analyze)!(id)).ok,true);
  assert.equal((await sessionCounts()).pending,0);
  for (const [channel, architecture] of [[IPC.buildSkill,"agent-skill"], [IPC.buildAutomation,"scout"]]) {
    // Stop after inspecting each builder's actual second request.
    await handlers.get(channel)!({sessionId:id,architecture});
  }
  assert.equal(bodies.filter(body=>body.includes("Inbox")).length,3);
  assert.equal(bodies.some(body=>body.includes(email)),false);
  const file = path.join(dir,"analysis.json");
  chmodSync(file,0o400);
  assert.equal((await handlers.get(IPC.updateAnalysis)!({sessionId:id,title:"New"})).ok,false);
  assert.equal(JSON.parse(readFileSync(file,"utf8")).title,"Task");
});
