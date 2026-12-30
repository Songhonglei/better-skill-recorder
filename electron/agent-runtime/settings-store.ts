import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { z } from "zod";
import defaultModelPresetsJson from "../../common/model-presets.defaults.json" with { type: "json" };

import type {
  AgentModelPreset,
  AgentProviderConfigFile,
  AgentProviderSettings,
  AgentProviderSettingsInput,
} from "../../common/provider-settings";
import { chatCompletionsUrl } from "./openai-compatible-runtime";
import {
  OPENAI_COMPATIBLE_ENV,
  type AgentRuntimeConfiguration,
} from "./runtime-factory";

const MAX_CONFIG_BYTES = 64 * 1024;
const SECRET_VERSION = 1;

const ModelPresetSchema = z.object({
  id: z.string().trim().min(1).max(256),
  label: z.string().trim().min(1).max(128),
  baseUrl: z.string().trim().min(1).max(2048).optional(),
  tokenPlanBaseUrl: z.string().trim().min(1).max(2048).optional(),
  badge: z.string().trim().min(1).max(3).optional(),
  source: z.string().trim().min(1).max(128).optional(),
  verified: z.boolean().optional(),
  capabilities: z.array(z.string().trim().min(1).max(64)).max(16).optional(),
}).strict();

const DEFAULT_MODEL_PRESETS = z.array(ModelPresetSchema).max(100).parse(
  defaultModelPresetsJson,
) as AgentModelPreset[];

const TOKEN_PLAN_BASE_URL = "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1";
const LEGACY_BUNDLED_MODEL_IDS = new Set([
  "qwen3.7-plus",
  "qwen3.8-max",
  "kimi-k2.5",
  "kimi-k2.6",
]);

function isLegacyBundledPresetSet(presets: AgentModelPreset[]): boolean {
  return presets.length > 0 && presets.every((preset) =>
    LEGACY_BUNDLED_MODEL_IDS.has(preset.id) &&
    !preset.tokenPlanBaseUrl &&
    ["Alibaba Cloud Token Plan", "Alibaba Cloud Model Studio API"].includes(preset.source ?? "") &&
    [TOKEN_PLAN_BASE_URL, "https://dashscope.aliyuncs.com/compatible-mode/v1"].includes(preset.baseUrl ?? "")
  );
}

const ConfigSchema = z.object({
  version: z.literal(1),
  // Accept the retired value only so existing installs migrate cleanly. It is
  // rewritten to an unconfigured custom endpoint on the next load.
  provider: z.enum(["copilot", "openai-compatible"]),
  openaiCompatible: z.object({
    baseUrl: z.string().max(2048),
    model: z.string().max(256),
    vision: z.boolean(),
    // Optional only for backward compatibility; reload migrates old files.
    modelPresets: z.array(ModelPresetSchema).max(100).optional(),
    apiKeyEnv: z.string().trim().min(1).max(128).optional(),
  }).strict(),
}).strict();

const SecretSchema = z.object({
  version: z.literal(SECRET_VERSION),
  apiKey: z.string().min(1),
  origin: z.string().optional(),
}).strict();

const DEFAULT_CONFIG: AgentProviderConfigFile = {
  version: 1,
  provider: "openai-compatible",
  openaiCompatible: {
    baseUrl: "",
    model: "",
    vision: true,
    modelPresets: DEFAULT_MODEL_PRESETS,
  },
};

export interface SecretCodec {
  available(): boolean;
  encrypt(value: string): Buffer;
  decrypt(value: Buffer): string;
}

export interface SafeStorageAvailability {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?: () => string;
}

/**
 * Electron exposes getSelectedStorageBackend only on Linux at runtime. Treat
 * Linux's basic_text fallback as unavailable, while macOS and Windows rely on
 * their native credential stores without calling the Linux-only method.
 */
export function safeStorageIsUsable(
  storage: SafeStorageAvailability,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!storage.isEncryptionAvailable()) return false;
  if (platform !== "linux") return true;
  return typeof storage.getSelectedStorageBackend === "function" &&
    storage.getSelectedStorageBackend() !== "basic_text";
}

export interface AgentSettingsStoreOptions {
  configPath: string;
  secretPath: string;
  codec: SecretCodec;
  /** Known platform capability, used to avoid probing native credentials at startup. */
  secureStorageAvailable?: boolean;
  env?: NodeJS.ProcessEnv;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function atomicWrite(file: string, value: string): void {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = path.join(dir, `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, value, { encoding: "utf8", mode: 0o600 });
    renameSync(temporary, file);
    try {
      chmodSync(file, 0o600);
    } catch {
      // Windows does not implement POSIX modes; encrypted content is still protected.
    }
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function parseVision(raw: string | undefined, fallback: boolean): boolean {
  const value = raw?.trim().toLowerCase();
  if (!value) return fallback;
  if (["true", "1", "yes", "on"].includes(value)) return true;
  if (["false", "0", "no", "off"].includes(value)) return false;
  throw new Error(`${OPENAI_COMPATIBLE_ENV.vision} must be true or false.`);
}

function validateInput(
  input: AgentProviderSettingsInput,
  modelPresets: AgentModelPreset[],
): AgentProviderConfigFile {
  if (
    !input ||
    typeof input !== "object" ||
    typeof input.baseUrl !== "string" ||
    typeof input.model !== "string" ||
    typeof input.vision !== "boolean" ||
    (input.apiKey !== undefined && typeof input.apiKey !== "string") ||
    (input.clearApiKey !== undefined && typeof input.clearApiKey !== "boolean")
  ) {
    throw new Error("Invalid model settings payload.");
  }
  if (input.apiKey && input.apiKey.length > 16 * 1024) {
    throw new Error("API key is too large.");
  }
  if (input.provider !== "openai-compatible") {
    throw new Error("Choose an OpenAI-compatible provider.");
  }
  const config: AgentProviderConfigFile = {
    version: 1,
    provider: input.provider,
    openaiCompatible: {
      baseUrl: input.baseUrl.trim(),
      model: input.model.trim(),
      vision: input.vision,
      modelPresets,
    },
  };
  if (config.provider === "openai-compatible") {
    chatCompletionsUrl(config.openaiCompatible.baseUrl);
    if (!config.openaiCompatible.model) throw new Error("Model name is required.");
  }
  ConfigSchema.parse(config);
  return config;
}

function origin(base: string): string {
  return base ? chatCompletionsUrl(base).origin : "";
}

/**
 * Owns the user-editable provider file and the separately encrypted API key.
 * Environment variables remain the highest-priority, process-only escape hatch.
 */
export class AgentSettingsStore {
  private fileConfig: AgentProviderConfigFile = DEFAULT_CONFIG;
  private configError: string | undefined;
  private readonly env: NodeJS.ProcessEnv;
  private environmentOrigin?: string;
  private readonly environmentApiKey: string | undefined;

  constructor(private readonly options: AgentSettingsStoreOptions) {
    this.env = options.env ?? process.env;
    this.environmentApiKey = this.env[OPENAI_COMPATIBLE_ENV.apiKey];
    if (this.env === process.env) delete process.env[OPENAI_COMPATIBLE_ENV.apiKey];
    this.reload();
  }

  reload(): AgentProviderSettings {
    this.configError = undefined;
    if (!existsSync(this.options.configPath)) {
      this.fileConfig = DEFAULT_CONFIG;
      atomicWrite(this.options.configPath, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
      return this.snapshot();
    }
    const previous = this.fileConfig;
    try {
      const raw = readFileSync(this.options.configPath, "utf8");
      if (Buffer.byteLength(raw) > MAX_CONFIG_BYTES) {
        throw new Error("Provider configuration is too large.");
      }
      const parsed = ConfigSchema.parse(JSON.parse(raw));
      if (parsed.provider === "openai-compatible") origin(parsed.openaiCompatible.baseUrl);
      const configuredPresets = parsed.openaiCompatible.modelPresets ?? DEFAULT_MODEL_PRESETS;
      const presetsWithBundledEndpoints = configuredPresets.map((preset) => {
        if (preset.baseUrl) return preset;
        const bundled = DEFAULT_MODEL_PRESETS.find((candidate) => candidate.id === preset.id);
        return bundled?.baseUrl ? { ...preset, baseUrl: bundled.baseUrl } : preset;
      });
      const migratedBundledPresets = isLegacyBundledPresetSet(presetsWithBundledEndpoints)
        ? DEFAULT_MODEL_PRESETS
        : presetsWithBundledEndpoints;
      const needsPresetMigration = parsed.openaiCompatible.modelPresets === undefined ||
        migratedBundledPresets !== presetsWithBundledEndpoints ||
        presetsWithBundledEndpoints.some((preset, index) => preset !== configuredPresets[index]);
      const needsProviderMigration = parsed.provider === "copilot";
      this.fileConfig = {
        ...parsed,
        provider: "openai-compatible",
        openaiCompatible: {
          ...parsed.openaiCompatible,
          ...(needsProviderMigration ? { baseUrl: "", model: "" } : {}),
          modelPresets: migratedBundledPresets,
        },
      };
      // Bind legacy encrypted bytes to their existing file endpoint without decrypting.
      const legacy = this.secretRecord();
      if (legacy && legacy.origin === undefined) {
        atomicWrite(this.options.secretPath, JSON.stringify({
          ...legacy, origin: origin(this.fileConfig.openaiCompatible.baseUrl),
        }));
      }
      if (needsPresetMigration || needsProviderMigration) {
        atomicWrite(this.options.configPath, `${JSON.stringify(this.fileConfig, null, 2)}\n`);
      }
    } catch (error) {
      this.fileConfig = previous;
      this.configError = `Could not read provider configuration: ${message(error)}`;
    }
    return this.snapshot();
  }

  snapshot(): AgentProviderSettings {
    const effective = this.effectiveValues();
    const configured = Boolean(effective.baseUrl.trim() && effective.model.trim());
    const hasEnvironmentKey = Boolean(this.environmentKey(effective.baseUrl));
    // Do not touch Keychain/credential storage when an environment key already
    // wins. Besides being unnecessary, a newly signed local build may trigger a
    // blocking OS authorization prompt before the first application window exists.
    // Presence is enough for the settings UI. Never decrypt merely to render a
    // page: locally signed updates may require a visible Keychain confirmation.
    const hasStoredKey = configured && this.secretRecord()?.origin === origin(effective.baseUrl);
    return {
      provider: effective.provider,
      baseUrl: effective.baseUrl,
      model: effective.model,
      vision: effective.vision,
      modelPresets: this.fileConfig.openaiCompatible.modelPresets,
      hasApiKey: Boolean(hasEnvironmentKey || hasStoredKey),
      apiKeySource: hasEnvironmentKey
        ? "environment"
        : hasStoredKey
          ? "secure-storage"
          : "none",
      secureStorageAvailable:
        this.options.secureStorageAvailable ?? this.options.codec.available(),
      configPath: this.options.configPath,
      configured,
      ...(this.configError ? { configError: this.configError } : {}),
      environmentOverrides: this.environmentOverrides(),
    };
  }

  runtimeConfiguration(options: { includeSecureKey?: boolean } = {}): AgentRuntimeConfiguration {
    const effective = this.effectiveValues();
    const configured = Boolean(effective.baseUrl.trim() && effective.model.trim());
    const apiKey = configured
      ? this.environmentKey(effective.baseUrl) ||
        (options.includeSecureKey === false ? undefined : this.readSecureApiKey(effective.baseUrl))
      : undefined;
    return {
      provider: "openai-compatible",
      baseUrl: effective.baseUrl,
      model: effective.model,
      supportsVision: effective.vision,
      ...(apiKey ? { apiKey } : {}),
    };
  }

  preview(input: AgentProviderSettingsInput): AgentRuntimeConfiguration {
    const config = validateInput(input, this.fileConfig.openaiCompatible.modelPresets);
    const typedKey = input.apiKey?.trim();
    const base = config.openaiCompatible.baseUrl;
    const existingKey = input.clearApiKey || typedKey ? undefined :
      this.environmentKey(base) || this.readSecureApiKey(base);
    return {
      provider: "openai-compatible",
      baseUrl: config.openaiCompatible.baseUrl,
      model: config.openaiCompatible.model,
      supportsVision: config.openaiCompatible.vision,
      ...(typedKey || existingKey ? { apiKey: typedKey || existingKey } : {}),
    };
  }

  save(input: AgentProviderSettingsInput): AgentProviderSettings {
    const config = validateInput(input, this.fileConfig.openaiCompatible.modelPresets);
    const apiKeyEnv = this.fileConfig.openaiCompatible.apiKeyEnv;
    const base = config.openaiCompatible.baseUrl;
    const sameOrigin = origin(base) === origin(this.fileConfig.openaiCompatible.baseUrl);
    if (apiKeyEnv && sameOrigin) config.openaiCompatible.apiKeyEnv = apiKeyEnv;
    if (!sameOrigin && this.environmentApiKey && this.fileConfig.openaiCompatible.baseUrl && !this.env[OPENAI_COMPATIBLE_ENV.baseUrl]) {
      throw new Error("Set SKILL_RECORDER_OPENAI_BASE_URL together with the environment key before changing providers.");
    }
    const serialized = JSON.stringify(ConfigSchema.parse(config), null, 2) + "\n";
    if (Buffer.byteLength(serialized) > MAX_CONFIG_BYTES) throw new Error("Provider configuration is too large.");
    const typedKey = input.apiKey?.trim();
    if (typedKey) this.writeSecureApiKey(typedKey, base);
    else if (input.clearApiKey) this.deleteSecureApiKey();
    atomicWrite(this.options.configPath, serialized);
    this.fileConfig = config;
    this.configError = undefined;
    return this.snapshot();
  }

  private effectiveValues(): {
    provider: "openai-compatible";
    baseUrl: string;
    model: string;
    vision: boolean;
  } {
    const envProvider = this.env[OPENAI_COMPATIBLE_ENV.provider]?.trim();
    if (envProvider && envProvider !== "openai-compatible") {
      throw new Error(`${OPENAI_COMPATIBLE_ENV.provider} must be "openai-compatible".`);
    }
    return {
      provider: "openai-compatible",
      baseUrl:
        this.env[OPENAI_COMPATIBLE_ENV.baseUrl]?.trim() ||
        this.fileConfig.openaiCompatible.baseUrl,
      model:
        this.env[OPENAI_COMPATIBLE_ENV.model]?.trim() ||
        this.fileConfig.openaiCompatible.model,
      vision: parseVision(
        this.env[OPENAI_COMPATIBLE_ENV.vision],
        this.fileConfig.openaiCompatible.vision,
      ),
    };
  }

  private environmentOverrides(): string[] {
    const fields: string[] = [];
    if (this.env[OPENAI_COMPATIBLE_ENV.provider]?.trim()) fields.push("provider");
    if (this.env[OPENAI_COMPATIBLE_ENV.baseUrl]?.trim()) fields.push("baseUrl");
    if (this.env[OPENAI_COMPATIBLE_ENV.model]?.trim()) fields.push("model");
    if (this.env[OPENAI_COMPATIBLE_ENV.vision]?.trim()) fields.push("vision");
    if (this.environmentKey(this.effectiveValues().baseUrl)) fields.push("apiKey");
    return fields;
  }

  private environmentKey(base: string): string | undefined {
    const ref = this.fileConfig.openaiCompatible.apiKeyEnv;
    const key = this.environmentApiKey || (ref && this.env[ref]);
    if (!key) return undefined;
    const configured = this.effectiveValues().baseUrl;
    if (!configured) return base ? undefined : key;
    // An explicit environment endpoint and key form a pair. A key used
    // without a paired URL stays bound across file edits and restarts.
    if (!this.environmentOrigin) {
      const endpoint = origin(configured);
      if (this.env[OPENAI_COMPATIBLE_ENV.baseUrl]?.trim() && this.environmentApiKey) {
        this.environmentOrigin = endpoint;
      } else {
        const binding = this.options.secretPath + ".env-origin";
        try {
          if (!existsSync(binding)) atomicWrite(binding, endpoint);
          this.environmentOrigin = readFileSync(binding, "utf8").trim();
        } catch { return undefined; }
      }
    }
    return origin(base) === this.environmentOrigin ? key : undefined;
  }

  private secretRecord() {
    try {
      return SecretSchema.parse(JSON.parse(readFileSync(this.options.secretPath, "utf8")));
    } catch { return undefined; }
  }

  private readSecureApiKey(base: string): string | undefined {
    const record = this.secretRecord();
    if (!record || record.origin !== origin(base) || !this.options.codec.available()) return undefined;
    try {
      return this.options.codec.decrypt(Buffer.from(record.apiKey, "base64"));
    } catch { return undefined; }
  }

  private writeSecureApiKey(apiKey: string, base: string): void {
    if (!this.options.codec.available()) {
      throw new Error(
        "Secure credential storage is unavailable. Use SKILL_RECORDER_OPENAI_API_KEY instead.",
      );
    }
    const encrypted = this.options.codec.encrypt(apiKey).toString("base64");
    atomicWrite(
      this.options.secretPath,
      `${JSON.stringify({ version: SECRET_VERSION, origin: origin(base), apiKey: encrypted }, null, 2)}\n`,
    );
  }

  private deleteSecureApiKey(): void {
    if (existsSync(this.options.secretPath)) unlinkSync(this.options.secretPath);
  }
}
