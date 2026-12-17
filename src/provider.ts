import { Buffer } from "node:buffer";

import type { GenerationArtifactUrlResolver } from "@hypit/generation";
import { EndpointServiceError, credentialRef, defineEndpoint, wakeAfter } from "@hypit/hypit/endpoint";
import type {
  AsyncEndpoint,
  CredentialRef,
  EndpointActionLimits,
  EndpointCredential,
  EndpointInvocationContext,
  EndpointOutcome,
  EndpointPricingDocument,
  EndpointPricingReader,
  ImmediateEndpointHandler,
  ResourceStore,
} from "@hypit/hypit/endpoint";
import { EndpointHttpError, EndpointResponseError, EndpointTransportError, withRequestDeadline } from "@hypit/hypit/endpoint/http";
import { canonicalize } from "@hypit/hypit/protocol";
import type { BlobRef, CanonicalValue, CapabilityRef } from "@hypit/hypit/protocol";

import { HARYAI_API, HARYAI_MODELS_URL, HARYAI_PRICING } from "./catalog.js";
import { HaryAiHttpError, HaryAiServiceError, haryAiTaskFailure } from "./errors.js";
import { capabilityKey, haryAiRoutes } from "./routes.js";
import type { HaryAiRoute } from "./routes.js";

export const haryAiProviderModuleRef = { name: "hypit-provider-haryai", version: "1" } as const;

export type CreateHaryAiProviderOptions = {
  readonly instance?: string;
  readonly pool?: string;
  /** Defaults to https://api.haryai.com. */
  readonly baseUrl?: string;
  readonly apiKey?: CredentialRef;
  /** Send each model's Unlock (fewer content limits, smaller discount) where it has one. */
  readonly unlock?: boolean;
  readonly defaultConcurrency?: number;
  readonly actionLimits?: EndpointActionLimits;
  readonly pollIntervalMs?: number;
  readonly requestTimeoutMs?: number;
  readonly operationTimeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  /** Publish a reference at a URL HaryAI can fetch, instead of sending it inline. */
  readonly publicAssetUrl?: (artifact: BlobRef, resources: ResourceStore, fields?: Readonly<Record<string, string | number | boolean>>) => Promise<string>;
};

type Handle = {
  readonly contract: "haryai.task@1";
  readonly taskId: string;
  readonly route: string;
  readonly startedAt: number;
  readonly url?: string;
};

const MB = 1_000_000;

/**
 * References travel inline as `data:` URLs; HaryAI stores each one and hands
 * upstream a link. These are the media types it stores, the per-file sizes
 * upstream takes (images 30 MB, audio 15 MB, Seedance video 50 MB, HappyWan
 * video 200 MB), and a cap on the whole request under HaryAI's body limit.
 */
const INLINE_TYPES: Readonly<Record<string, readonly string[]>> = {
  image: ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/bmp", "image/tiff", "image/heic", "image/heif"],
  video: ["video/mp4", "video/quicktime"],
  audio: ["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave"],
};
const INLINE_BYTES = {
  ark: { image: 30 * MB, video: 50 * MB, audio: 15 * MB },
  dashscope: { image: 30 * MB, video: 200 * MB, audio: 15 * MB },
  image: { image: 20 * MB, video: 0, audio: 0 },
  // Seed Audio: images 10 MB; a clip to split or a video to dub may be larger
  // than a voice clip, within its 60 MB request.
  audio: { image: 10 * MB, video: 60 * MB, audio: 60 * MB },
} as const;
const BODY_BYTES = 100 * MB;
const AUDIO_BODY_BYTES = 60 * MB;
/** A Seed Audio request holds its connection until the audio is made: a dubbing takes about as long as the video. */
const AUDIO_TIMEOUT_MS = 15 * 60_000;

const PATHS = {
  ark: { submit: "/api/v3/contents/generations/tasks", task: (id: string) => `/api/v3/contents/generations/tasks/${encodeURIComponent(id)}` },
  dashscope: { submit: "/api/v1/services/aigc/video-generation/video-synthesis", task: (id: string) => `/api/v1/tasks/${encodeURIComponent(id)}` },
} as const;

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function object(value: unknown, subject: string): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), `${subject} must be an object`);
  return value as Record<string, unknown>;
}
function httpsUrl(value: unknown, subject: string): string {
  assert(typeof value === "string" && /^https:\/\//u.test(value), `${subject} has no HTTPS URL`);
  return value;
}
function trimBase(value: string): string {
  const trimmed = value.trim().replace(/\/+$/u, "");
  assert(trimmed.length > 0, "HaryAI baseUrl is empty");
  return trimmed;
}
function apiKey(credentials: Readonly<Record<string, EndpointCredential>>): string {
  const value = credentials.apiKey?.secret;
  if (typeof value !== "string" || value.length === 0) {
    throw new HaryAiServiceError("HARYAI_CREDENTIAL_UNAVAILABLE",
      "HaryAI API key is unavailable; store one for this Endpoint with hypit auth login (get it at haryai.com/en/dashboard)");
  }
  return value;
}

/** What a stored image is, from its first bytes: the service picks the container. */
function imageType(bytes: Uint8Array): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57) return "image/webp";
  throw new EndpointResponseError("HaryAI returned an image in an unknown format");
}

function failure(error: unknown): EndpointOutcome {
  if (!(error instanceof EndpointServiceError || error instanceof EndpointHttpError
    || error instanceof EndpointTransportError || error instanceof EndpointResponseError)) throw error;
  const code = error instanceof EndpointServiceError || error instanceof EndpointHttpError ? error.code : "HARYAI_ERROR";
  return { status: "failed", failure: { code, message: error.message } };
}

/** Transport failures and 429/5xx while polling keep the same task. */
function retrying(error: unknown, handle: CanonicalValue, pollIntervalMs: number, deadlineAt?: number): EndpointOutcome | undefined {
  const delay = error instanceof EndpointTransportError ? pollIntervalMs
    : error instanceof EndpointHttpError && (error.status === 429 || error.status >= 500) ? error.retryAfterMs ?? pollIntervalMs
      : undefined;
  if (delay === undefined) return undefined;
  return { status: "pending", handle, wakeAt: Math.min(Date.now() + delay, deadlineAt ?? Number.MAX_SAFE_INTEGER), progress: { phase: "retrying" } };
}

class HaryAiClient {
  constructor(readonly baseUrl: string, readonly timeout: number, readonly fetcher: typeof globalThis.fetch) {}

  async json(path: string, key: string | undefined, init: RequestInit = {}, model?: string): Promise<Record<string, unknown>> {
    const url = /^https?:\/\//u.test(path) ? path : `${this.baseUrl}${path}`;
    return await withRequestDeadline(this.timeout, async ({ signal, wait }) => {
      const response = await wait(this.fetcher(url, {
        ...init, signal,
        headers: { ...(key === undefined ? {} : { authorization: `Bearer ${key}` }), ...(init.headers ?? {}) },
      }));
      const text = await wait(response.text());
      if (!response.ok) {
        throw new HaryAiHttpError(response.status, response.headers, text,
          { method: init.method ?? "GET", path, ...(model === undefined ? {} : { model }) });
      }
      try { return object(text.length === 0 ? {} : JSON.parse(text), "HaryAI response"); } catch {
        throw new EndpointResponseError(`HaryAI returned invalid JSON (${response.status})`);
      }
    }, () => new EndpointTransportError("HaryAI request timed out", { timeout: true }));
  }

  /** Result links need no key; the key only goes to the API. */
  async download(url: string): Promise<{ readonly bytes: Uint8Array; readonly mediaType: string }> {
    return await withRequestDeadline(this.timeout, async ({ signal, wait }) => {
      const response = await wait(this.fetcher(url, { signal }));
      if (!response.ok) throw new HaryAiHttpError(response.status, response.headers, "", { method: "GET", path: "result link" });
      const bytes = new Uint8Array(await wait(response.arrayBuffer()));
      return { bytes, mediaType: response.headers.get("content-type")?.split(";", 1)[0]?.trim() || "video/mp4" };
    }, () => new EndpointTransportError("HaryAI download timed out", { timeout: true }));
  }
}

function resolverFor(route: HaryAiRoute, context: EndpointInvocationContext,
  publicAssetUrl: CreateHaryAiProviderOptions["publicAssetUrl"]): GenerationArtifactUrlResolver {
  const resolved = new Map<string, Promise<string>>();
  return (artifact, fields) => {
    const existing = resolved.get(artifact.resource);
    if (existing !== undefined) return existing;
    const promise = (async () => {
      if (publicAssetUrl !== undefined) return await publicAssetUrl(artifact, context.resources, fields);
      const kind = artifact.mediaType.split("/", 1)[0] ?? "";
      const types = INLINE_TYPES[kind];
      assert(types !== undefined && types.includes(artifact.mediaType.toLowerCase()),
        `HaryAI takes ${Object.values(INLINE_TYPES).flat().join(", ")} references, not ${artifact.mediaType}`);
      const limit = INLINE_BYTES[route.protocol][kind as "image" | "video" | "audio"];
      assert(artifact.size <= limit, limit === 0
        ? `HaryAI ${route.routes[0]!.model} takes no ${kind} references`
        : `HaryAI takes ${kind} references up to ${limit / MB} MB here; ${artifact.resource} is ${artifact.size} bytes`);
      const bytes = await context.resources.get(artifact.resource);
      assert(bytes !== undefined && bytes.byteLength === artifact.size, `Reference ${artifact.resource} is unavailable or has changed`);
      return `data:${artifact.mediaType.toLowerCase()};base64,${Buffer.from(bytes).toString("base64")}`;
    })();
    resolved.set(artifact.resource, promise);
    return promise;
  };
}

async function compile(route: HaryAiRoute, context: EndpointInvocationContext,
  publicAssetUrl: CreateHaryAiProviderOptions["publicAssetUrl"]): Promise<{ readonly model: string; readonly path?: string; readonly payload: Record<string, unknown>; readonly body: string }> {
  const request = route.prepare(context.need.constraints);
  await context.reportProgress?.({ phase: `Preparing HaryAI request: ${request.model}` });
  const payload = await request.compile(resolverFor(route, context, publicAssetUrl));
  const body = JSON.stringify(payload);
  const size = Buffer.byteLength(body);
  const limit = route.protocol === "audio" ? AUDIO_BODY_BYTES : BODY_BYTES;
  assert(size <= limit, `HaryAI takes requests up to ${limit / MB} MB; inline references make this one ${size} bytes. Use shorter reference clips or publicAssetUrl.`);
  return { model: request.model, ...(request.path === undefined ? {} : { path: request.path }), payload, body };
}

/** A reference's bytes, from the data: URL it was resolved to (or the link publicAssetUrl gave). */
async function referenceFile(client: HaryAiClient, url: string): Promise<Blob> {
  const data = /^data:([^;,]+);base64,(.*)$/su.exec(url);
  if (data !== null) return new Blob([Buffer.from(data[2]!, "base64")], { type: data[1]! });
  const file = await client.download(url);
  return new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mediaType });
}

/** GPT-Image edits: OpenAI's multipart form, references as `image[]` files. */
async function editsForm(client: HaryAiClient, payload: Record<string, unknown>): Promise<FormData> {
  const form = new FormData();
  for (const [name, value] of Object.entries(payload)) {
    if (name === "image") continue;
    form.set(name, String(value));
  }
  const images = Array.isArray(payload.image) ? payload.image.filter((url): url is string => typeof url === "string") : [];
  for (const [index, url] of images.entries()) {
    const file = await referenceFile(client, url);
    form.append("image[]", file, `reference-${index + 1}.${file.type.split("/")[1] ?? "png"}`);
  }
  return form;
}

function videoEndpoint(client: HaryAiClient, routeFor: (capability: CapabilityRef) => HaryAiRoute | undefined,
  pollIntervalMs: number, maxOperationMs: number, publicAssetUrl: CreateHaryAiProviderOptions["publicAssetUrl"]): AsyncEndpoint {
  return {
    async start(context) {
      try {
        const route = routeFor(context.need.capability);
        assert(route !== undefined && (route.protocol === "ark" || route.protocol === "dashscope"), "HaryAI has no video route for this capability");
        const protocol = route.protocol;
        const { model, body } = await compile(route, context, publicAssetUrl);
        await context.reportProgress?.({ phase: `Submitting HaryAI request: ${model}` });
        let response: Record<string, unknown>;
        try {
          response = await client.json(PATHS[protocol].submit, apiKey(context.credentials), {
            method: "POST",
            headers: { "content-type": "application/json", ...(protocol === "dashscope" ? { "x-dashscope-async": "enable" } : {}) },
            body,
          }, model);
        } catch (error) {
          if (error instanceof EndpointTransportError) {
            return { status: "failed", failure: { code: "HARYAI_SUBMISSION_UNKNOWN",
              message: `HaryAI submission got no answer; the task may exist. List recent tasks before submitting again: ${error.message}` } };
          }
          throw error;
        }
        const id = protocol === "ark" ? response.id : object(response.output ?? {}, "HaryAI submit output").task_id;
        if (typeof id !== "string" || id.length === 0) throw new EndpointResponseError("HaryAI response has no task id");
        const handle: Handle = { contract: "haryai.task@1", taskId: id, route: route.key, startedAt: Date.now() };
        const receipt = { id };
        await context.checkpoint?.({ handle: canonicalize(handle), receipt });
        return { ...wakeAfter(canonicalize(handle), pollIntervalMs, Date.now(), { phase: "submitted" }), receipt };
      } catch (error) {
        return failure(error);
      }
    },
    async poll(context) {
      let deadlineAt: number | undefined;
      try {
        const handle = object(context.handle, "HaryAI handle") as unknown as Handle;
        const route = routeFor(context.need.capability);
        assert(route !== undefined && (route.protocol === "ark" || route.protocol === "dashscope") && handle.contract === "haryai.task@1" && handle.route === route.key,
          "HaryAI handle does not belong to this capability");
        const receipt = { id: handle.taskId };
        deadlineAt = handle.startedAt + maxOperationMs;
        if (Date.now() >= deadlineAt) {
          return { status: "failed", receipt, failure: { code: "HARYAI_OPERATION_TIMEOUT",
            message: `HaryAI task ${handle.taskId} ran past operationTimeoutMs (${maxOperationMs}); it may still finish remotely` } };
        }
        const task = await client.json(PATHS[route.protocol].task(handle.taskId), apiKey(context.credentials));
        const rejected = haryAiTaskFailure(route.protocol, task, handle.taskId);
        if (rejected !== undefined) return { ...failure(rejected), receipt };
        if (route.protocol === "ark") {
          const status = String(task.status);
          if (status === "queued" || status === "running") return { ...wakeAfter(canonicalize(handle), pollIntervalMs, Date.now(), { phase: status }), receipt };
          if (status !== "succeeded") throw new EndpointResponseError(`HaryAI returned unknown task status ${status}`);
          const url = httpsUrl(object(task.content, "HaryAI task content").video_url, "HaryAI task");
          return { status: "ready", handle: canonicalize({ ...handle, url }), receipt };
        }
        const output = object(task.output, "HaryAI task output");
        const status = String(output.task_status);
        if (status === "PENDING" || status === "RUNNING") return { ...wakeAfter(canonicalize(handle), pollIntervalMs, Date.now(), { phase: status.toLowerCase() }), receipt };
        if (status !== "SUCCEEDED") throw new EndpointResponseError(`HaryAI returned unknown task status ${status}`);
        return { status: "ready", handle: canonicalize({ ...handle, url: httpsUrl(output.video_url, "HaryAI task") }), receipt };
      } catch (error) {
        return retrying(error, context.handle, pollIntervalMs, deadlineAt) ?? failure(error);
      }
    },
    async collect(context) {
      try {
        const handle = object(context.handle, "HaryAI handle") as unknown as Handle;
        const route = routeFor(context.need.capability);
        assert(route !== undefined && handle.route === route.key, "HaryAI handle does not belong to this capability");
        await context.reportProgress?.({ phase: "Receiving the generated video" });
        const video = await client.download(httpsUrl(handle.url, "HaryAI handle"));
        const blob = await context.resources.put(video.bytes, video.mediaType);
        return { status: "completed", result: { value: route.packageResult([blob]) }, receipt: { id: handle.taskId } };
      } catch (error) {
        return retrying(error, context.handle, pollIntervalMs) ?? failure(error);
      }
    },
  };
}

function imageHandler(client: HaryAiClient, routeFor: (capability: CapabilityRef) => HaryAiRoute | undefined,
  publicAssetUrl: CreateHaryAiProviderOptions["publicAssetUrl"]): ImmediateEndpointHandler {
  return async (context) => {
    const route = routeFor(context.need.capability);
    assert(route !== undefined && route.protocol === "image", "HaryAI has no image route for this capability");
    const { model, path, payload, body } = await compile(route, context, publicAssetUrl);
    await context.reportProgress?.({ phase: `Generating with HaryAI: ${model}` });
    const response = path === "/v1/images/edits"
      ? await client.json(path, apiKey(context.credentials), { method: "POST", body: await editsForm(client, payload) }, model)
      : await client.json("/v1/images/generations", apiKey(context.credentials),
        { method: "POST", headers: { "content-type": "application/json" }, body }, model);
    const data = response.data;
    if (!Array.isArray(data) || data.length === 0) throw new EndpointResponseError("HaryAI image response has no data");
    const blobs: BlobRef[] = [];
    for (const [index, item] of data.entries()) {
      const entry = object(item, `HaryAI image ${index + 1}`);
      if (typeof entry.b64_json === "string" && entry.b64_json.length > 0) {
        const bytes = new Uint8Array(Buffer.from(entry.b64_json, "base64"));
        blobs.push(await context.resources.put(bytes, imageType(bytes)));
      } else {
        const image = await client.download(httpsUrl(entry.url, `HaryAI image ${index + 1}`));
        blobs.push(await context.resources.put(image.bytes, imageType(image.bytes)));
      }
    }
    return { value: route.packageResult(blobs) };
  };
}

/**
 * Seed Audio: Ark's synchronous /api/v3/contents/generations. The answer is
 * the finished audio, `content.audios[]` links (a separation has a link per
 * track), downloaded and stored in the order returned.
 */
function audioHandler(client: HaryAiClient, routeFor: (capability: CapabilityRef) => HaryAiRoute | undefined,
  publicAssetUrl: CreateHaryAiProviderOptions["publicAssetUrl"]): ImmediateEndpointHandler {
  return async (context) => {
    const route = routeFor(context.need.capability);
    assert(route !== undefined && route.protocol === "audio", "HaryAI has no audio route for this capability");
    const { model, body } = await compile(route, context, publicAssetUrl);
    await context.reportProgress?.({ phase: `Generating with HaryAI: ${model}` });
    const response = await client.json("/api/v3/contents/generations", apiKey(context.credentials),
      { method: "POST", headers: { "content-type": "application/json" }, body }, model);
    const audios = object(response.content ?? {}, "HaryAI audio content").audios;
    if (!Array.isArray(audios) || audios.length === 0) throw new EndpointResponseError("HaryAI audio response has no audio");
    const blobs: BlobRef[] = [];
    for (const [index, item] of audios.entries()) {
      await context.reportProgress?.({ phase: `Receiving audio ${index + 1} of ${audios.length}` });
      const audio = await client.download(httpsUrl(object(item, `HaryAI audio ${index + 1}`).url, `HaryAI audio ${index + 1}`));
      blobs.push(await context.resources.put(audio.bytes, audio.mediaType.startsWith("audio/") ? audio.mediaType : audioType(payloadFormat(body))));
    }
    return { value: route.packageResult(blobs) };
  };
}
const payloadFormat = (body: string) => (JSON.parse(body) as { output_format?: string }).output_format ?? "wav";
const audioType = (format: string) => (format === "mp3" ? "audio/mpeg" : "audio/wav");

/**
 * Prices for one request, from the key's own `/v1/models` (a partner's key
 * sees its price list) or, without a key, the public list. Rates and their
 * units as HaryAI publishes them; no total is computed here.
 */
function pricingReader(client: HaryAiClient, routeFor: (capability: CapabilityRef) => HaryAiRoute | undefined): EndpointPricingReader {
  let cached: { readonly at: number; readonly key: string | undefined; readonly models: Promise<readonly Record<string, unknown>[]> } | undefined;
  const list = (key: string | undefined) => {
    if (cached === undefined || cached.key !== key || Date.now() - cached.at > 60_000) {
      const source = key === undefined ? HARYAI_MODELS_URL : "/v1/models";
      const models = client.json(source, key).then((body) => {
        const items = key === undefined ? body.models : body.data;
        return Array.isArray(items) ? items.map((item) => object(item, "HaryAI model")) : [];
      });
      cached = { at: Date.now(), key, models };
      models.catch(() => { cached = undefined; });
    }
    return cached.models;
  };
  return async ({ request, credentials }): Promise<readonly EndpointPricingDocument[]> => {
    const route = routeFor(request.capability);
    if (route === undefined) return [];
    const id = route.routes[0]!.model;
    let key: string | undefined;
    try { key = apiKey(await credentials()); } catch { key = undefined; }
    const entry = (await list(key)).find((model) => model.id === id);
    if (entry === undefined) {
      return [{ source: HARYAI_PRICING, data: canonicalize({ id, available: false }),
        summary: `HaryAI ${id} is not open to this key; GET /v1/models lists the models it may use` }];
    }
    const data = canonicalize(Object.fromEntries(["id", "name", "discountPercent", "price", "officialPrice", "billing"]
      .filter((name) => entry[name] !== undefined).map((name) => [name, entry[name] as CanonicalValue])));
    const price = object(entry.price ?? {}, "HaryAI price");
    const official = object(entry.officialPrice ?? {}, "HaryAI official price");
    const rates = object(price.perSecond ?? price.perImage ?? {}, "HaryAI rates");
    const officialRates = object(official.perSecond ?? official.perImage ?? {}, "HaryAI official rates");
    const tiers = Object.entries(rates).sort(([a], [b]) => parseFloat(a) * (a.endsWith("K") ? 1000 : 1) - parseFloat(b) * (b.endsWith("K") ? 1000 : 1)).map(([tier, value]) => `${tier} $${String(value)}${officialRates[tier] === undefined ? "" : ` (official $${String(officialRates[tier])})`}`);
    const discount = typeof entry.discountPercent === "number" ? `, ${entry.discountPercent}% off the official price` : "";
    const reference = route.protocol === "ark" && entry.billing !== undefined && typeof (entry.billing as Record<string, unknown>).tokensPerSecond === "object"
      ? ". With a reference video, billing tokens = (input video s + output s) x width x height x 24 / 1024, at the official with-reference token rate times the same share"
      : "";
    const summary = `HaryAI ${id} (${String(entry.name ?? id)}): ${tiers.join(", ")}; ${String(price.unit ?? "USD")}${discount}${reference}. A failed task is not charged.`;
    return [{ source: key === undefined ? HARYAI_MODELS_URL : `${client.baseUrl}/v1/models`, data, summary }];
  };
}

export function createHaryAiProvider(options: CreateHaryAiProviderOptions = {}) {
  const requestTimeoutMs = options.requestTimeoutMs ?? 300_000;
  const operationTimeoutMs = options.operationTimeoutMs ?? 60 * 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 10_000;
  for (const [name, value] of Object.entries({ requestTimeoutMs, operationTimeoutMs, pollIntervalMs })) {
    assert(Number.isSafeInteger(value) && value > 0, `HaryAI ${name} must be a positive integer`);
  }
  const client = new HaryAiClient(trimBase(options.baseUrl ?? HARYAI_API), requestTimeoutMs, options.fetch ?? globalThis.fetch);
  const routes = haryAiRoutes(options.unlock === true);
  const byKey = new Map(routes.map((route) => [route.key, route]));
  const routeFor = (capability: CapabilityRef) => byKey.get(capabilityKey(capability));
  const video = videoEndpoint(client, routeFor, pollIntervalMs, operationTimeoutMs, options.publicAssetUrl);
  const image = imageHandler(client, routeFor, options.publicAssetUrl);
  const audioClient = new HaryAiClient(client.baseUrl, Math.max(requestTimeoutMs, AUDIO_TIMEOUT_MS), client.fetcher);
  const audio = audioHandler(audioClient, routeFor, options.publicAssetUrl);
  const instance = options.instance ?? (options.unlock === true ? "haryai.unlock" : "haryai.default");
  return defineEndpoint({
    instance,
    pool: options.pool ?? instance,
    pricing: { kind: "page", url: HARYAI_PRICING },
    readPricing: pricingReader(client, routeFor),
    credentials: { apiKey: options.apiKey ?? credentialRef("local", "haryai.api-key") },
    credentialInputs: { apiKey: { label: "HaryAI API key" } },
    defaultConcurrency: options.defaultConcurrency ?? 4,
    ...(options.actionLimits === undefined ? {} : { actionLimits: options.actionLimits }),
    capabilities: routes.map((route) => route.protocol === "image" || route.protocol === "audio"
      ? { capability: route.capability, returns: route.returns, lifecycle: "immediate" as const, handler: route.protocol === "image" ? image : audio, capacity: route.capability.name, supports: route.supports }
      : { capability: route.capability, returns: route.returns, lifecycle: "asynchronous" as const, endpoint: video, capacity: route.capability.name, supports: route.supports }),
  });
}
