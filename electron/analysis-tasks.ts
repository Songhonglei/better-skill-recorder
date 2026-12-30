import type { AnalyzeResult } from "../common/ipc";

export class AnalysisTasks {
  private readonly active = new Map<string, AbortController>();
  constructor(private readonly notify: (id: string) => void = () => {}) {}
  changed(id: string) { this.notify(id); }
  busy(id?: string) { return id ? this.active.has(id) : this.active.size > 0; }
  cancel(id: string) { this.active.get(id)?.abort(); }

  async run(id: string, work: (signal: AbortSignal) => Promise<AnalyzeResult>): Promise<AnalyzeResult> {
    if (this.busy(id)) return { ok: false, error: "Analysis already running." };
    const task = new AbortController();
    this.active.set(id, task);
    try {
      this.notify(id);
      return await work(task.signal);
    } catch (error) {
      return task.signal.aborted ? { ok: false, canceled: true } :
        { ok: false, error: error instanceof Error ? error.message : String(error) };
    } finally {
      this.active.delete(id);
      this.notify(id);
    }
  }
}
