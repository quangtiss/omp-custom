import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

const BASE_URL = "http://127.0.0.1:8317/v1";
const PROVIDER_ID = "cliproxy";

// CLIProxyAPI's /v1/models only returns {id, object, owned_by}, so the shape of
// the Codex models (effort levels, context window, modalities) has to come from
// CLIProxyAPI's own static model definitions. Snapshot of
// `/v8/management/routing/model-definitions/codex` on CLIProxyAPI v8.1.29.
// Levels are the effective reasoning_effort values CLIProxyAPI validates: omitting
// minimal/persistent/ultra here is deliberate (chat-completions rejects those or
// maps them to Codex-only wire values).
type KnownModel = {
	levels?: string[];
	contextWindow: number;
	maxTokens: number;
	input: ("text" | "image" | "audio")[];
};

const CODEX_MODEL_META: Record<string, KnownModel> = {
	"gpt-6.3-astra": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image", "audio"] },
	"gpt-6.2-astra": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6.2-sol": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 500000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6-astra": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6-sol": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6.1-sol": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6.1-terra": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 500000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6-luna": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-6-chat-thinking": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-5.6-sol": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 921000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-5.6-terra": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 921000, maxTokens: 128000, input: ["text", "image"] },
	"gpt-5.6-luna": { levels: ["low", "medium", "high", "xhigh", "max"], contextWindow: 921000, maxTokens: 128000, input: ["text", "image"] },
	"codex-auto-review": { levels: ["low", "medium", "high", "xhigh"], contextWindow: 272000, maxTokens: 128000, input: ["text", "image"] },
};

const IMAGE_MODEL_RE = /^gpt-image-/;

type ApiModelConfig = {
	id: string;
	name: string;
	api: "openai-completions" | "openai-images";
	kind?: "chat" | "image";
	input: ("text" | "image" | "audio")[];
	cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
	reasoning: boolean;
	thinking?: { mode: "effort"; efforts: string[] };
	compat?: { thinkingFormat: "openai"; supportsReasoningEffort: boolean };
	contextWindow: number;
	maxTokens: number;
};

function read(source: unknown, key: string): unknown {
	if (source === null || typeof source !== "object") return undefined;
	return key in source ? Reflect.get(source, key) : undefined;
}

function positiveInteger(value: unknown, fallback: number): number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

function firstString(...values: unknown[]): string | undefined {
	for (const value of values) {
		if (typeof value === "string" && value.length > 0) return value;
	}
	return undefined;
}

/** Dynamic refresh hands us a discovery context; startup hands us nothing. */
function credentialKey(input: unknown): string | undefined {
	if (typeof input === "string") return firstString(input);

	const apiKey = firstString(read(input, "apiKey"));
	if (apiKey) return apiKey;

	const credential = read(input, "credential");
	const access = read(credential, "type") === "oauth" ? firstString(read(credential, "access")) : undefined;
	return access ?? firstString(read(credential, "key"));
}

function modelRows(payload: unknown): unknown[] {
	if (Array.isArray(payload)) return payload;
	const data = read(payload, "data");
	if (Array.isArray(data)) return data;
	const models = read(payload, "models");
	return Array.isArray(models) ? models : [];
}

function toModelConfig(row: unknown): ApiModelConfig | undefined {
	const id = firstString(read(row, "id"));
	if (!id) return undefined;

	// CLIProxyAPI serves the Codex image models on /v1/images/generations and
	// /v1/images/edits. They are a different API/kind (not chat completions), so
	// register them as image models with the openai-images transport (the api's
	// default kind is `image`; keep it explicit for `modelRoles.image`).
	if (IMAGE_MODEL_RE.test(id)) {
		return {
			id,
			name: `${PROVIDER_ID}/${id}`,
			api: "openai-images",
			kind: "image",
			input: ["text", "image"],
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			reasoning: false,
			contextWindow: 10000,
			maxTokens: 10000,
		};
	}

	const known = CODEX_MODEL_META[id];
	const capabilities = read(row, "capabilities");
	const vision = read(capabilities, "vision") === true || read(row, "vision") === true;
	const thinking = known?.levels?.length
		? { mode: "effort" as const, efforts: [...known.levels] }
		: undefined;
	return {
		id,
		// Status line and pickers print this verbatim; keep the provider/model path intact.
		name: `${PROVIDER_ID}/${id}`,
		api: "openai-completions",
		input: known
			? [...known.input]
			: vision ? ["text", "image"] : ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		// Unknown models stay non-reasoning: without verified effort levels, omp
		// would probe the endpoint with real completions (costing tokens) and an
		// unsupported reasoning_effort is rejected with HTTP 400 by CLIProxyAPI.
		reasoning: thinking !== undefined,
		...(thinking
			? {
				thinking,
				// Explicit dialect skips omp's request-time probes; CLIProxyAPI accepts
				// top-level reasoning_effort on /v1/chat/completions and enforces the
				// model's level list. "off" maps to the lowest listed effort, which is
				// what Codex models support (they have no true zero-effort level).
				compat: { thinkingFormat: "openai" as const, supportsReasoningEffort: true },
			}
			: {}),
		contextWindow: known?.contextWindow ?? positiveInteger(
			read(capabilities, "contextWindow") ?? read(row, "contextWindow") ?? read(row, "context_length"),
			128000,
		),
		maxTokens: known?.maxTokens ?? positiveInteger(
			read(capabilities, "maxOutput") ?? read(row, "maxOutput") ?? read(row, "max_completion_tokens"),
			16384,
		),
	};
}

async function loadModels(input?: unknown): Promise<ApiModelConfig[]> {
	const apiKey = credentialKey(input);
	if (!apiKey) return [];

	const timeout = AbortSignal.timeout(8000);
	const signalValue = read(input, "signal");
	const signal = signalValue instanceof AbortSignal ? signalValue : undefined;
	const response = await fetch(`${BASE_URL}/models`, {
		headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	});
	if (!response.ok) {
		throw new Error(`CLIProxyAPI model list failed (HTTP ${response.status})`);
	}

	const rows = modelRows(await response.json());
	return rows.map(toModelConfig).filter((model): model is ApiModelConfig => model !== undefined);
}

export default function (pi: ExtensionAPI) {
	let models: ApiModelConfig[] = [];

	pi.registerProvider(PROVIDER_ID, {
		name: "CLIProxyAPI",
		baseUrl: BASE_URL,
		api: "openai-completions",
		authHeader: true,
		oauth: {
			name: "CLIProxyAPI API key",
			async login(callbacks) {
				const key = (
					await callbacks.onPrompt({
						message: "Enter your CLIProxyAPI API key (access.api-keys in ~/.cliproxy/config.yaml)",
						placeholder: "CLIProxyAPI API key",
						secret: true,
					})
				).trim();
				if (!key) throw new Error("CLIProxyAPI API key cannot be empty");

				try {
					models = await loadModels(key);
				} catch (error) {
					const detail = error instanceof Error ? error.message : String(error);
					throw new Error(`CLIProxyAPI rejected that key or is unreachable: ${detail}`);
				}

				return { refresh: "", access: key, expires: Number.MAX_SAFE_INTEGER };
			},
			async refreshToken(credentials) {
				return credentials;
			},
			getApiKey(credentials) {
				return credentials.access;
			},
		},
		models,
		async fetchDynamicModels(context) {
			try {
				let key = credentialKey(context);
				if (!key) {
					const token = await pi.exec("omp", ["token", PROVIDER_ID], { timeout: 8000 });
					key = token.code === 0 ? token.stdout.trim() : undefined;
				}
				if (!key) {
					models = [];
				} else {
					const signalValue = read(context, "signal");
					models = await loadModels({
						apiKey: key,
						signal: signalValue instanceof AbortSignal ? signalValue : undefined,
					});
				}
			} catch (error) {
				// Surface the failure instead of returning an empty roster, which discovery would cache.
				const detail = error instanceof Error ? error.message : String(error);
				throw new Error(`CLIProxyAPI model discovery failed: ${detail}`);
			}
			return models;
		},
	});
}
