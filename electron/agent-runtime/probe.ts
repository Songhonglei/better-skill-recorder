import { createAgentRuntimeFactoryFromConfig, type AgentRuntimeConfiguration } from "./runtime-factory";

export async function testAgentConfiguration(config: AgentRuntimeConfiguration): Promise<string> {
  const factory = createAgentRuntimeFactoryFromConfig(config);
  const runtime = factory.create("SettingsProbe");
  try {
    await runtime.checkConnection();
    let called = false;
    let imageRequested = false;
    const vision = runtime.capabilities.vision;
    const session = await runtime.createSession({
      systemInstructions:
        vision
          ? "This is a connection test. First call provider_probe_image by itself. After the image result arrives, call provider_probe_done. Return no prose."
          : "This is a connection test. You must call provider_probe_done exactly once and return no prose.",
      tools: [
        ...(vision ? [{
          name: "provider_probe_image",
          description: "Return a harmless 16-pixel PNG to verify image tool-result transport.",
          parameters: { type: "object", properties: {}, additionalProperties: false },
          handler: () => {
            imageRequested = true;
            return {
              resultType: "success" as const,
              textResultForLlm: "The visual transport probe is attached. Call provider_probe_done now.",
              binaryResultsForLlm: [{
                type: "image" as const,
                mimeType: "image/png",
                data: "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAE0lEQVQ4jWNgGAWjYBSMAgYwAAAEEAABPVV/HQAAAABJRU5ErkJggg==",
              }],
            };
          },
        }] : []),
        {
          name: "provider_probe_done",
          description: "Confirm that OpenAI-compatible function calling works.",
          parameters: { type: "object", properties: {}, additionalProperties: false },
          completesRun: true,
          handler: () => {
            if (vision && !imageRequested) throw new Error("Request the image first.");
            called = true;
            return "Connection and tool calling confirmed.";
          },
        },
      ],
    });
    try {
      await session.run(
        vision
          ? "Run the two-stage tool and visual transport probe now."
          : "Call provider_probe_done now.",
        { timeoutMs: 30_000 },
      );
    } finally {
      await session.dispose().catch(() => undefined);
    }
    if (!called) {
      throw new Error("The endpoint replied, but the model did not call the required tool.");
    }
    return vision
      ? "Endpoint, authentication, tool calling, and image transport are ready."
      : "Endpoint, model, authentication, and tool calling are ready.";
  } finally {
    await runtime.dispose().catch(() => undefined);
  }
}
