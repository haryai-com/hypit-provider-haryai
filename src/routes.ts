import {
  compileWireRequest,
  generationTypes,
  sealGeneratedAudioSet,
  sealGeneratedImageSet,
  sealGeneratedVideoSet,
  selectWireModelForRequest,
} from "@hypit/generation";
import type { GenerationArtifactUrlResolver, GenerationRequest } from "@hypit/generation";
import type { EndpointRequest, EndpointSupport } from "@hypit/hypit/endpoint";
import { canonicalize } from "@hypit/hypit/protocol";
import type { BlobRef, CanonicalValue, CapabilityRef, StoredValue, TypeRef } from "@hypit/hypit/protocol";

import type { HaryAiImageModel, HaryAiOwnImageModel, HaryAiVideoModel } from "./catalog.js";
import { haryAiMappings } from "./mapping.js";
import type { HaryAiMapping } from "./mapping.js";

export type HaryAiPreparedRequest = {
  /** The HaryAI model id this request sends. */
  readonly model: string;
  /** Images only: the API path, and whether the body goes as multipart files (GPT-Image edits). */
  readonly path?: "/v1/images/generations" | "/v1/images/edits";
  readonly compile: (resolve: GenerationArtifactUrlResolver) => Promise<Record<string, unknown>>;
};

export type HaryAiRoute = HaryAiMapping & {
  readonly key: string;
  readonly returns: TypeRef;
  readonly supports: (request: EndpointRequest) => EndpointSupport;
  readonly prepare: (constraints: CanonicalValue) => HaryAiPreparedRequest;
  readonly packageResult: (artifacts: readonly BlobRef[]) => StoredValue;
};

export function capabilityKey(capability: CapabilityRef): string {
  return `${capability.module.name}@${capability.module.version}#${capability.name}`;
}

type Ports = GenerationRequest["ports"];

function first(ports: Ports, port: string): string | number | boolean | undefined {
  const value = ports[port]?.[0];
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? value : undefined;
}
function has(ports: Ports, port: string, pending: readonly string[]): boolean {
  return (ports[port]?.length ?? 0) > 0 || pending.includes(port);
}
function urls(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

/** Ratios HaryAI's Nano Banana takes; `auto` sends none. */
const IMAGE_RATIOS = ["auto", "1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"];

/**
 * What HaryAI cannot do with a request the Hypit model allows, decided before
 * anything is uploaded or charged. `undefined` means supported.
 */
function rejection(mapping: HaryAiMapping, ports: Ports, pending: readonly string[]): string | undefined {
  const id = mapping.routes[0]!.model;
  // This package's own models are HaryAI's: their ports already are what HaryAI takes.
  if (mapping.own) return undefined;
  const resolution = first(ports, "resolution");
  if (mapping.protocol === "image") {
    const model = mapping.model as HaryAiImageModel;
    const ratio = first(ports, "aspectRatio");
    if (ratio !== undefined && !IMAGE_RATIOS.includes(String(ratio))) return `HaryAI ${id} does not render ${String(ratio)}`;
    if (resolution !== undefined && !model.sizes.includes(String(resolution))) return `HaryAI ${id} renders ${model.sizes.join(", ")}, not ${String(resolution)}`;
    return undefined;
  }
  const model = mapping.model as HaryAiVideoModel;
  if (resolution !== undefined && !model.resolutions.includes(String(resolution).toLowerCase())) {
    return `HaryAI ${id} renders ${model.resolutions.join(", ")}, not ${String(resolution)}`;
  }
  const duration = first(ports, "duration");
  if (typeof duration === "number" && duration !== -1 && (duration < model.minSeconds || duration > model.maxSeconds)) {
    return `HaryAI ${id} makes ${model.minSeconds} to ${model.maxSeconds} seconds, not ${duration}`;
  }
  for (const [port, kind] of [["referenceImage", "image"], ["referenceVideo", "video"], ["referenceAudio", "audio"]] as const) {
    const count = ports[port]?.length ?? 0;
    if (count > model.refs[kind]) return `HaryAI ${id} takes up to ${model.refs[kind]} reference ${kind}s, not ${count}`;
  }
  if (mapping.protocol === "ark") {
    // Not passed through HaryAI's Seedance today; refused rather than dropped.
    if (first(ports, "webSearch") === true) return `HaryAI ${id} has no web search`;
    return undefined;
  }
  // HappyWan
  if (!has(ports, "prompt", pending)) return `HaryAI ${id} needs a prompt, also with media`;
  if (has(ports, "lastFrame", pending) && !has(ports, "firstFrame", pending)) return `HaryAI ${id} takes a last frame only after a first frame`;
  if (first(ports, "returnLastFrame") === true) return `HaryAI ${id} does not return the last frame`;
  if (first(ports, "outputFormat") === "mov") return `HaryAI ${id} returns MP4 only`;
  if (first(ports, "watermark") === true) return `HaryAI ${id} does not add a watermark`;
  return undefined;
}

function item(kind: "image_url" | "video_url" | "audio_url", url: string, role: string) {
  return { type: kind, [kind]: { url }, role };
}

/** ModelArk's task body: one `content` array of the prompt and role-tagged media. */
function arkBody(model: string, input: Record<string, unknown>): Record<string, unknown> {
  const content = [
    ...(typeof input.text === "string" ? [{ type: "text", text: input.text }] : []),
    ...urls([input.first_frame]).map((url) => item("image_url", url, "first_frame")),
    ...urls([input.last_frame]).map((url) => item("image_url", url, "last_frame")),
    ...urls(input.reference_image).map((url) => item("image_url", url, "reference_image")),
    ...urls(input.reference_video).map((url) => item("video_url", url, "reference_video")),
    ...urls(input.reference_audio).map((url) => item("audio_url", url, "reference_audio")),
  ];
  const body: Record<string, unknown> = { model, content };
  for (const key of ["resolution", "ratio", "duration", "generate_audio"]) {
    if (input[key] !== undefined) body[key] = input[key];
  }
  return body;
}

/** Model Studio's video-synthesis body: `input` (prompt, media) and `parameters`. */
function dashscopeBody(model: string, input: Record<string, unknown>): Record<string, unknown> {
  const media = [
    ...urls([input.first_frame]).map((url) => ({ type: "first_frame", url })),
    ...urls([input.last_frame]).map((url) => ({ type: "last_frame", url })),
    ...urls(input.reference_image).map((url) => ({ type: "reference_image", url })),
    ...urls(input.reference_video).map((url) => ({ type: "reference_video", url })),
    ...urls(input.reference_audio).map((url) => ({ type: "reference_audio", url })),
  ];
  const parameters: Record<string, unknown> = {};
  if (typeof input.resolution === "string") parameters.resolution = input.resolution.toUpperCase();
  for (const key of ["ratio", "duration", "audio", "reference_task_type"]) {
    if (input[key] !== undefined) parameters[key] = input[key];
  }
  return { model, input: { prompt: input.prompt, ...(media.length > 0 ? { media } : {}) }, parameters };
}

/** OpenAI Images, as HaryAI serves Nano Banana; the image comes back inline. */
function imageBody(model: string, input: Record<string, unknown>): Record<string, unknown> {
  const images = urls(input.image);
  return {
    model,
    prompt: input.prompt,
    ...(images.length > 0 ? { image: images } : {}),
    ...(input.aspect_ratio !== undefined && input.aspect_ratio !== "auto" ? { aspect_ratio: input.aspect_ratio } : {}),
    ...(input.image_size !== undefined ? { image_size: input.image_size } : {}),
    response_format: "b64_json",
    n: 1,
  };
}

/**
 * This package's own image models, by dialect (docs/image.md). "aspect":
 * Nano Banana's, as above. "size": Seedream, `size` in pixels for a ratio
 * (or the size name alone), references in JSON `image`. "openai": GPT-Image,
 * `size` in pixels and `quality`; with references the request goes to
 * /v1/images/edits as multipart `image[]` files (provider.ts sends it).
 */
function ownImageBody(model: HaryAiOwnImageModel, id: string, input: Record<string, unknown>): Record<string, unknown> {
  if (model.dialect === "aspect") return imageBody(id, input);
  const images = urls(input.image);
  const ratio = typeof input.aspect_ratio === "string" ? input.aspect_ratio : undefined;
  const tier = typeof input.image_size === "string" ? input.image_size : undefined;
  const pixels = (r: string, t: string) => {
    const value = model.pixels?.[r]?.[t];
    if (value === undefined) throw new Error(`HaryAI ${id} has no size for ${r} at ${t}`);
    return value;
  };
  if (model.dialect === "size") {
    const size = ratio !== undefined ? pixels(ratio, tier ?? model.sizes.at(-1)!) : tier;
    return { model: id, prompt: input.prompt, ...(size === undefined ? {} : { size }), ...(images.length > 0 ? { image: images } : {}), response_format: "b64_json", n: 1 };
  }
  const size = ratio === undefined && tier === undefined ? undefined : pixels(ratio ?? "1:1", tier ?? "1K");
  return {
    model: id, prompt: input.prompt,
    ...(size === undefined ? {} : { size }),
    ...(input.quality !== undefined ? { quality: input.quality } : {}),
    ...(images.length > 0 ? { image: images } : {}),
    n: 1,
  };
}

/** Seed Audio on Ark's synchronous API: one `content` array whose roles decide the task. */
function audioBody(model: string, input: Record<string, unknown>): Record<string, unknown> {
  const content = [
    ...(typeof input.text === "string" ? [{ type: "text", text: input.text }] : []),
    ...urls(input.reference_audio).map((url) => item("audio_url", url, "reference_audio")),
    ...urls(input.reference_image).map((url) => item("image_url", url, "reference_image")),
    ...urls(input.reference_video).map((url) => item("video_url", url, "reference_video")),
    ...urls(input.separate_audio).map((url) => item("audio_url", url, "separate_audio")),
    ...urls(input.dubbing_video).map((url) => item("video_url", url, "dubbing_video")),
  ];
  return {
    model, content,
    ...(input.output_format !== undefined ? { output_format: input.output_format } : {}),
    ...(input.target_language !== undefined ? { dubbing_config: { target_language: input.target_language } } : {}),
  };
}

function body(mapping: HaryAiMapping, model: string, input: Record<string, unknown>): Record<string, unknown> {
  if (mapping.protocol === "audio") return audioBody(model, input);
  if (mapping.protocol === "image") return mapping.own ? ownImageBody(mapping.model as HaryAiOwnImageModel, model, input) : imageBody(model, input);
  return mapping.protocol === "ark" ? arkBody(model, input) : dashscopeBody(model, input);
}

export function haryAiRoutes(unlock: boolean): readonly HaryAiRoute[] {
  return haryAiMappings(unlock).map((mapping) => ({
    ...mapping,
    key: capabilityKey(mapping.capability),
    returns: mapping.result === "image" ? generationTypes.imageSet : mapping.result === "audio" ? generationTypes.audioSet : generationTypes.videoSet,
    supports: (request) => {
      const ports = (request.constraints as unknown as GenerationRequest).ports ?? {};
      const reason = rejection(mapping, ports, request.pendingInputs?.map((slot) => slot.input) ?? []);
      return reason === undefined ? { status: "supported" } : { status: "unsupported", reason };
    },
    prepare: (constraints) => {
      const request = constraints as unknown as GenerationRequest;
      const reason = rejection(mapping, request.ports, []);
      if (reason !== undefined) throw new Error(reason);
      const model = selectWireModelForRequest(mapping, request);
      const edits = mapping.protocol === "image" && mapping.own && (mapping.model as HaryAiOwnImageModel).dialect === "openai"
        && (request.ports.images?.length ?? 0) > 0;
      return {
        model,
        ...(mapping.protocol === "image" ? { path: edits ? "/v1/images/edits" as const : "/v1/images/generations" as const } : {}),
        compile: async (resolve) => body(mapping, model,
          (await compileWireRequest(mapping, request, resolve)).input as Record<string, unknown>),
      };
    },
    packageResult: (artifacts) => ({
      kind: "inline",
      value: canonicalize(mapping.result === "image"
        ? sealGeneratedImageSet({ images: artifacts })
        : mapping.result === "audio" ? sealGeneratedAudioSet({ audios: artifacts })
          : sealGeneratedVideoSet({ videos: artifacts })),
    }),
  }));
}
