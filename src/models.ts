import { blobTypes } from "@hypit/hypit/blob";
import { generationPort, sealGenerationMediaBinding, sealGenerationPortTable, sealGenerationRequestDraft } from "@hypit/generation";
import type { GenerationMediaRole, GenerationPort, GenerationPortRequirement, GenerationPortTable, GenerationPortValue, GenerationRequest } from "@hypit/generation";
import { createExactModelPrimaryGenerationFragment, defineExactModelModule, exactModelMediaInputNames, exactModelTextInputName } from "@hypit/generation/model";
import type { ExactModelEndpoint, ExactModelMediaInput, ExactModelTextInput } from "@hypit/generation/model";
import type {
  StructuredSurfaceDeclaration, StructuredElement, StructuredSurfaceHandler, SurfaceAttributeVocabulary,
  SurfaceChildVocabulary, SurfaceDecodeOutput, SurfaceRecordDraft, SurfaceResolvedReference,
} from "@hypit/hypit/markup";
import type { ModuleRef } from "@hypit/hypit/protocol";
import { textTypes, verifyText } from "@hypit/hypit/text";

import { HARYAI_AUDIO_MODELS, HARYAI_MODULE, HARYAI_OWN_IMAGE_MODELS, HARYAI_OWN_VIDEO_MODELS } from "./catalog.js";
import type { HaryAiAudioModel, HaryAiOwnImageModel, HaryAiOwnVideoModel } from "./catalog.js";

/**
 * This package's own Model module: every model HaryAI sells that no Hypit
 * model package defines, one exact Capability per model, named by its HaryAI
 * slug. Source imports it as `<import as="haryai" from="hypit-provider-haryai@1"/>`;
 * the HaryAI Provider in the same package serves it. The port tables come
 * from HaryAI's model files (src/catalog.ts), so a model HaryAI adds arrives
 * with the next release.
 */
export const haryAiModuleRef: ModuleRef = { name: HARYAI_MODULE, version: "1" };

const one = 1;
const scalar = (name: string, value: GenerationPort["value"], required = false): GenerationPort =>
  ({ name, value, minItems: required ? one : 0, maxItems: one }) as GenerationPort;
const media = (name: string, accepts: GenerationMediaRole, maxItems: number): GenerationPort =>
  ({ name, value: { kind: "media", accepts: [accepts] }, minItems: 0, maxItems });

const REFERENCE_PORTS = { image: "referenceImage", video: "referenceVideo", audio: "referenceAudio" } as const;

function videoTable(model: HaryAiOwnVideoModel): GenerationPortTable {
  const refs = (["image", "video", "audio"] as const).filter((kind) => model.refs[kind] > 0);
  return sealGenerationPortTable({
    model: model.capability,
    result: "video",
    ports: [
      scalar("prompt", { kind: "text" }, true),
      media("firstFrame", "image", 1),
      media("lastFrame", "image", 1),
      ...refs.map((kind) => media(REFERENCE_PORTS[kind], kind, model.refs[kind])),
      scalar("resolution", { kind: "enum", values: [...model.resolutions] }),
      scalar("aspectRatio", { kind: "enum", values: [...model.ratios] }),
      scalar("duration", { kind: "number", integer: true, minimum: model.minSeconds, maximum: model.maxSeconds }, !model.durationOptional),
      ...(model.generateAudio ? [scalar("generateAudio", { kind: "boolean" })] : []),
    ],
    requires: [
      { kind: "requiresPresent", port: "lastFrame", needs: ["firstFrame"] },
      // First frame, and references, are two ways to start a video that one request can't mix.
      ...refs.map((kind): GenerationPortRequirement => ({ kind: "atMostOneOf", ports: [REFERENCE_PORTS[kind], "firstFrame"] })),
    ],
  });
}

function imageTable(model: HaryAiOwnImageModel): GenerationPortTable {
  return sealGenerationPortTable({
    model: model.capability,
    result: "image",
    ports: [
      scalar("prompt", { kind: "text" }, true),
      media("images", "image", model.maxRefs),
      scalar("aspectRatio", { kind: "enum", values: [...model.ratios] }),
      scalar("resolution", { kind: "enum", values: [...model.sizes] }),
      ...(model.dialect === "openai" ? [scalar("quality", { kind: "enum", values: ["low", "medium", "high"] })] : []),
    ],
    requires: [],
  });
}

/** One request does one task, decided by which inputs it carries (docs/audio.md). */
function audioTable(model: HaryAiAudioModel): GenerationPortTable {
  const apart = (a: string, b: string): GenerationPortRequirement => ({ kind: "atMostOneOf", ports: [a, b] });
  return sealGenerationPortTable({
    model: model.capability,
    result: "audio",
    ports: [
      scalar("prompt", { kind: "text", maxChars: 10_000 }),
      media("referenceAudio", "audio", model.refs.audio),
      media("referenceImage", "image", model.refs.image),
      media("referenceVideo", "video", model.refs.video),
      media("separateAudio", "audio", 1),
      media("dubbingVideo", "video", 1),
      scalar("targetLanguage", { kind: "enum", values: [...model.dubbingTo] }),
      scalar("outputFormat", { kind: "enum", values: ["wav", "mp3"] }),
    ],
    requires: [
      apart("referenceImage", "referenceAudio"),
      apart("referenceImage", "referenceVideo"),
      ...["referenceAudio", "referenceImage", "referenceVideo", "dubbingVideo"].map((port) => apart("separateAudio", port)),
      ...["referenceAudio", "referenceImage", "referenceVideo", "prompt"].map((port) => apart("dubbingVideo", port)),
      { kind: "requiresPresent", port: "separateAudio", needs: ["prompt"] },
      { kind: "requiresPresent", port: "dubbingVideo", needs: ["targetLanguage"] },
      { kind: "requiresPresent", port: "targetLanguage", needs: ["dubbingVideo"] },
    ],
  });
}

function requireAudioInput(request: GenerationRequest): void {
  const has = (port: string) => (request.ports[port]?.length ?? 0) > 0;
  if (!has("prompt") && !has("dubbingVideo")) throw new Error("Seed Audio needs a prompt, or a video to dub");
}

const pascal = (slug: string) => slug.split("-").map((part) => part[0]!.toUpperCase() + part.slice(1)).join("");

type Kind = "video" | "image" | "audio";
type OwnModel =
  | { readonly kind: "video"; readonly model: HaryAiOwnVideoModel; readonly ports: GenerationPortTable }
  | { readonly kind: "image"; readonly model: HaryAiOwnImageModel; readonly ports: GenerationPortTable }
  | { readonly kind: "audio"; readonly model: HaryAiAudioModel; readonly ports: GenerationPortTable };

export const HARYAI_OWN_MODELS: readonly OwnModel[] = [
  ...HARYAI_OWN_VIDEO_MODELS.map((model): OwnModel => ({ kind: "video", model, ports: videoTable(model) })),
  ...HARYAI_OWN_IMAGE_MODELS.map((model): OwnModel => ({ kind: "image", model, ports: imageTable(model) })),
  ...HARYAI_AUDIO_MODELS.map((model): OwnModel => ({ kind: "audio", model, ports: audioTable(model) })),
];

export const haryAiDefinition = defineExactModelModule({
  module: haryAiModuleRef,
  endpoints: HARYAI_OWN_MODELS.map((own) => ({
    key: own.model.capability,
    requestTypeName: `${pascal(own.model.capability)}Request`,
    producerName: `request-${own.model.capability}`,
    ports: own.ports,
    ...(own.kind === "audio" ? { validateRequest: requireAudioInput } : {}),
  })),
});
export const haryAiEndpoints: Readonly<Record<string, ExactModelEndpoint>> = haryAiDefinition.endpoints;
export const haryAiManifest = haryAiDefinition.manifest;
export const haryAiComponent = haryAiDefinition.component;

/** Seal one request for a model of this module (tests, embedders). */
export function sealHaryAiRequest(capability: string, ports: GenerationRequest["ports"]): GenerationRequest {
  const endpoint = haryAiEndpoints[capability];
  if (endpoint === undefined) throw new Error(`hypit-provider-haryai has no model ${capability}`);
  return endpoint.sealRequest(ports);
}

// --- Markup -----------------------------------------------------------------

function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
const localName = (name: string) => (name.includes(":") ? name.slice(name.lastIndexOf(":") + 1) : name);
const sameType = (a: { name: string; module: ModuleRef }, b: { name: string; module: ModuleRef }) =>
  a.name === b.name && a.module.name === b.module.name && a.module.version === b.module.version;

function exact(element: StructuredElement, allowed: readonly string[], required: readonly string[]): void {
  const unknown = Object.keys(element.attributes).filter((name) => !allowed.includes(name));
  assert(unknown.length === 0, `${element.name} does not accept ${unknown[0]}`);
  const missing = required.filter((name) => element.attributes[name] === undefined);
  assert(missing.length === 0, `${element.name} requires ${missing.join(", ")}`);
}
function text(element: StructuredElement, name: string): string {
  const value = element.attributes[name];
  assert(typeof value === "string" && value.trim().length > 0, `${element.name}.${name} must be text`);
  return value.trim();
}
const optionalText = (element: StructuredElement, name: string) => (element.attributes[name] === undefined ? undefined : text(element, name));
function reference(element: StructuredElement, name: string, resolve: (path: string) => SurfaceResolvedReference | undefined): SurfaceResolvedReference {
  const value = element.attributes[name];
  assert(typeof value === "object" && value.kind === "reference", `${element.name}.${name} must be a reference`);
  const resolved = resolve(value.path);
  assert(resolved !== undefined, `${element.name}.${name} cannot resolve ${value.path}`);
  return resolved;
}
function promptReference(element: StructuredElement, resolve: (path: string) => SurfaceResolvedReference | undefined): SurfaceResolvedReference {
  const prompt = reference(element, "prompt", resolve);
  assert(sameType(prompt.type, textTypes.text), `${element.name}.prompt must reference Text`);
  if (prompt.record !== undefined) {
    assert(prompt.record.value.kind === "inline", `${element.name}.prompt must reference Text`);
    verifyText(prompt.record.value.value);
  }
  return prompt;
}
function mediaReference(element: StructuredElement, name: string, role: GenerationMediaRole,
  resolve: (path: string) => SurfaceResolvedReference | undefined): SurfaceResolvedReference {
  const value = reference(element, name, resolve);
  assert(sameType(value.type, blobTypes.blob), `${element.name}.${name} must reference a Blob`);
  const stored = value.record?.value;
  assert(stored === undefined || (stored.kind === "blob" && stored.mediaType.startsWith(`${role}/`)), `${element.name}.${name} must reference ${role} media`);
  return value;
}

const capabilitiesOf = (kind: Kind) => HARYAI_OWN_MODELS.filter((own) => own.kind === kind).map((own) => own.model.capability);

/** The model an element names: its HaryAI slug, or the HaryAI model id. */
function selectModel(element: StructuredElement, kind: Kind, accept: (own: OwnModel) => boolean = () => true): OwnModel {
  const requested = text(element, "model");
  const own = HARYAI_OWN_MODELS.find((item) => item.kind === kind && (item.model.capability === requested || item.model.id === requested));
  if (own === undefined) {
    const unlock = HARYAI_OWN_MODELS.find((item) => "unlockId" in item.model && item.model.unlockId === requested);
    assert(unlock === undefined, `${element.name}.model: ${requested} is ${unlock?.model.capability} on an Endpoint configured with "unlock": true; write model="${unlock?.model.capability}"`);
    throw new Error(`${element.name}.model must be one of ${capabilitiesOf(kind).filter((c) => accept(HARYAI_OWN_MODELS.find((m) => m.model.capability === c)!)).join(", ")}`);
  }
  assert(accept(own), `${element.name} does not take ${own.model.capability}`);
  return own;
}

type Media = { readonly port: string; readonly role: GenerationMediaRole; readonly source: SurfaceResolvedReference };

function children(element: StructuredElement, roles: readonly GenerationMediaRole[], portOf: (role: GenerationMediaRole) => string,
  resolve: (path: string) => SurfaceResolvedReference | undefined): Media[] {
  const result: Media[] = [];
  for (const child of element.children) {
    if (child.kind === "text") {
      assert(child.value.trim().length === 0, `${element.name} accepts only Reference children`);
      continue;
    }
    assert(localName(child.name) === "Reference", `${element.name} accepts only Reference children`);
    exact(child, roles, []);
    assert(!child.children.some((item) => item.kind === "element" || item.value.trim().length > 0), `${child.name} must be empty`);
    const given = roles.filter((role) => child.attributes[role] !== undefined);
    assert(given.length === 1, `${child.name} takes exactly one of ${roles.join(", ")}`);
    const role = given[0]!;
    result.push({ port: portOf(role), role, source: mediaReference(child, role, role, resolve) });
  }
  return result;
}

function enumValue(element: StructuredElement, attribute: string, table: GenerationPortTable, port: string): string | undefined {
  const value = optionalText(element, attribute);
  if (value === undefined) return undefined;
  const declared = generationPort(table, port);
  assert(declared.value.kind === "enum" && declared.value.values.includes(value),
    `${element.name}.${attribute} must be ${declared.value.kind === "enum" ? declared.value.values.join(", ") : "absent"} for ${table.model}`);
  return value;
}

function output(element: StructuredElement, own: OwnModel, scalars: Record<string, readonly GenerationPortValue[]>,
  prompt: SurfaceResolvedReference | undefined, mediaItems: readonly Media[]): SurfaceDecodeOutput {
  const endpoint = haryAiEndpoints[own.model.capability]!;
  const id = text(element, "id");
  for (const port of new Set(mediaItems.map((item) => item.port))) {
    const declared = generationPort(own.ports, port);
    const used = mediaItems.filter((item) => item.port === port).length;
    assert(used <= declared.maxItems, `${element.name} takes at most ${declared.maxItems} ${port} for ${own.model.capability}, not ${used}`);
  }
  const records: SurfaceRecordDraft[] = [{
    id: `${id}.draft`, type: endpoint.draftType,
    value: { kind: "inline", value: sealGenerationRequestDraft(own.ports, scalars) as never }, range: element.range,
  }];
  const inputs: Record<string, unknown> = { draft: { kind: "record", id: `${id}.draft` } };
  const textInputs: ExactModelTextInput[] = [];
  if (prompt !== undefined) {
    inputs[exactModelTextInputName("prompt")] = prompt.ref;
    textInputs.push({ name: "prompt", port: "prompt" });
  }
  const mediaInputs: ExactModelMediaInput[] = mediaItems.map((item, index) => {
    const name = `media-${String(index + 1).padStart(4, "0")}`;
    const binding = endpoint.mediaBindings[item.port];
    assert(binding !== undefined, `${own.model.capability} has no ${item.port} input`);
    const port = generationPort(own.ports, item.port);
    assert(port.value.kind === "media", `${own.model.capability} port ${item.port} is not media`);
    const bindingId = `${id}.${name}.binding`;
    records.push({
      id: bindingId, type: binding.type,
      value: { kind: "inline", value: sealGenerationMediaBinding(port as never, { role: item.role }) as never }, range: element.range,
    });
    const names = exactModelMediaInputNames(name);
    inputs[names.binding] = { kind: "record", id: bindingId };
    inputs[names.artifact] = item.source.ref;
    return { name, port: item.port };
  });
  const fragment = createExactModelPrimaryGenerationFragment(endpoint, mediaInputs, textInputs);
  return {
    records,
    fragments: [fragment],
    components: [{ id, fragment: fragment.id, inputs: inputs as never, outputs: { [own.kind]: `${id}.${own.kind}` }, range: element.range }],
  };
}

function integer(element: StructuredElement, name: string): number {
  const raw = text(element, name);
  assert(/^-?\d+$/u.test(raw), `${element.name}.${name} must be a whole number of seconds`);
  return Number(raw);
}
function booleanValue(element: StructuredElement, name: string): boolean | undefined {
  const value = optionalText(element, name);
  if (value === undefined) return undefined;
  assert(value === "true" || value === "false", `${element.name}.${name} must be true or false`);
  return value === "true";
}

const VIDEO_OPTIONAL = ["resolution", "aspect-ratio", "generate-audio", "duration"];

function videoScalars(element: StructuredElement, own: OwnModel): Record<string, readonly GenerationPortValue[]> {
  const model = own.model as HaryAiOwnVideoModel;
  const scalars: Record<string, GenerationPortValue[]> = {};
  if (element.attributes.duration !== undefined) {
    const seconds = integer(element, "duration");
    assert(seconds >= model.minSeconds && seconds <= model.maxSeconds,
      `${element.name}.duration must be ${model.minSeconds} to ${model.maxSeconds} seconds for ${model.capability}`);
    scalars.duration = [seconds];
  } else {
    assert(model.durationOptional, `${element.name} requires duration (${model.minSeconds} to ${model.maxSeconds} seconds) for ${model.capability}`);
  }
  const resolution = enumValue(element, "resolution", own.ports, "resolution");
  if (resolution !== undefined) scalars.resolution = [resolution];
  const ratio = enumValue(element, "aspect-ratio", own.ports, "aspectRatio");
  if (ratio !== undefined) scalars.aspectRatio = [ratio];
  const audio = booleanValue(element, "generate-audio");
  if (audio !== undefined) {
    assert(model.generateAudio, `${element.name}.generate-audio: ${model.capability} always adds sound`);
    scalars.generateAudio = [audio];
  }
  return scalars;
}

const decodeTextVideo: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "prompt", ...VIDEO_OPTIONAL], ["id", "model", "prompt"]);
  assert(element.children.every((child) => child.kind === "text" && child.value.trim().length === 0), `${element.name} must be empty`);
  const own = selectModel(element, "video");
  return output(element, own, videoScalars(element, own), promptReference(element, resolveReference), []);
};

const decodeFrameVideo: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "prompt", "first-frame", "last-frame", ...VIDEO_OPTIONAL], ["id", "model", "prompt", "first-frame"]);
  assert(element.children.every((child) => child.kind === "text" && child.value.trim().length === 0), `${element.name} must be empty`);
  const own = selectModel(element, "video");
  const frames: Media[] = [{ port: "firstFrame", role: "image", source: mediaReference(element, "first-frame", "image", resolveReference) }];
  if (element.attributes["last-frame"] !== undefined) {
    frames.push({ port: "lastFrame", role: "image", source: mediaReference(element, "last-frame", "image", resolveReference) });
  }
  return output(element, own, videoScalars(element, own), promptReference(element, resolveReference), frames);
};

const takesReferences = (own: OwnModel) => own.kind === "video" && own.model.refs.image + own.model.refs.video + own.model.refs.audio > 0;

const decodeReferenceVideo: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "prompt", ...VIDEO_OPTIONAL], ["id", "model", "prompt"]);
  const own = selectModel(element, "video", takesReferences);
  const model = own.model as HaryAiOwnVideoModel;
  const roles = (["image", "video", "audio"] as const).filter((kind) => model.refs[kind] > 0);
  const refs = children(element, roles, (role) => REFERENCE_PORTS[role as keyof typeof REFERENCE_PORTS], resolveReference);
  assert(refs.length > 0, `${element.name} requires at least one Reference child`);
  return output(element, own, videoScalars(element, own), promptReference(element, resolveReference), refs);
};

const decodeImage: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "prompt", "aspect-ratio", "resolution", "quality"], ["id", "model", "prompt"]);
  const own = selectModel(element, "image");
  const scalars: Record<string, GenerationPortValue[]> = {};
  const ratio = enumValue(element, "aspect-ratio", own.ports, "aspectRatio");
  if (ratio !== undefined) scalars.aspectRatio = [ratio];
  const resolution = enumValue(element, "resolution", own.ports, "resolution");
  if (resolution !== undefined) scalars.resolution = [resolution];
  if (element.attributes.quality !== undefined) {
    assert((own.model as HaryAiOwnImageModel).dialect === "openai", `${element.name}.quality applies to GPT-Image only`);
    scalars.quality = [enumValue(element, "quality", own.ports, "quality")!];
  }
  const refs = children(element, ["image"], () => "images", resolveReference);
  return output(element, own, scalars, promptReference(element, resolveReference), refs);
};

function audioFormat(element: StructuredElement, own: OwnModel): Record<string, GenerationPortValue[]> {
  const format = enumValue(element, "output-format", own.ports, "outputFormat");
  return format === undefined ? {} : { outputFormat: [format] };
}

const decodeAudio: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "prompt", "output-format"], ["id", "model", "prompt"]);
  const own = selectModel(element, "audio");
  const refs = children(element, ["audio", "image", "video"], (role) => REFERENCE_PORTS[role as keyof typeof REFERENCE_PORTS], resolveReference);
  return output(element, own, audioFormat(element, own), promptReference(element, resolveReference), refs);
};

const decodeSeparateAudio: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "prompt", "audio", "output-format"], ["id", "model", "prompt", "audio"]);
  assert(element.children.every((child) => child.kind === "text" && child.value.trim().length === 0), `${element.name} must be empty`);
  const own = selectModel(element, "audio");
  const source: Media = { port: "separateAudio", role: "audio", source: mediaReference(element, "audio", "audio", resolveReference) };
  return output(element, own, audioFormat(element, own), promptReference(element, resolveReference), [source]);
};

const decodeDubVideo: StructuredSurfaceHandler = ({ element, resolveReference }) => {
  exact(element, ["id", "model", "video", "language", "output-format"], ["id", "model", "video", "language"]);
  assert(element.children.every((child) => child.kind === "text" && child.value.trim().length === 0), `${element.name} must be empty`);
  const own = selectModel(element, "audio");
  const language = enumValue(element, "language", own.ports, "targetLanguage")!;
  const source: Media = { port: "dubbingVideo", role: "video", source: mediaReference(element, "video", "video", resolveReference) };
  return output(element, own, { ...audioFormat(element, own), targetLanguage: [language] }, undefined, [source]);
};

const attribute = (name: string, kind: SurfaceAttributeVocabulary["kind"], required: boolean, summary: string, extra: Partial<SurfaceAttributeVocabulary> = {}): SurfaceAttributeVocabulary =>
  ({ name, kind, required, summary, ...extra });
const idAttribute = attribute("id", "identifier", true, "Names this generation and prefixes the binding it publishes.");
const modelAttribute = (kind: Kind, summary: string, filter: (own: OwnModel) => boolean = () => true) =>
  attribute("model", "literal", true, summary, { values: HARYAI_OWN_MODELS.filter((own) => own.kind === kind && filter(own)).map((own) => own.model.capability) });
const promptAttribute = (summary: string) => attribute("prompt", "reference", true, summary, { accepts: [textTypes.text] });
const blobAttribute = (name: string, required: boolean, summary: string) => attribute(name, "reference", required, summary, { accepts: [blobTypes.blob] });

const uniq = (values: readonly string[]) => [...new Set(values)];
const allValues = (kind: Kind, port: string) => uniq(HARYAI_OWN_MODELS.filter((own) => own.kind === kind)
  .flatMap((own) => own.ports.ports.filter((item) => item.name === port))
  .flatMap((item) => (item.value.kind === "enum" ? item.value.values.map(String) : [])));

const videoAttributes = (filter?: (own: OwnModel) => boolean): SurfaceAttributeVocabulary[] => [
  idAttribute,
  modelAttribute("video", "The HaryAI video model, by its slug (or its HaryAI model id).", filter),
  promptAttribute("The Text edge describing the video."),
  attribute("duration", "literal", false, "Whole seconds within the model's range. Kling and Wan pick the length when it is left out; Seedance requires it."),
  attribute("resolution", "literal", false, "The size band; each model lists its own.", { values: allValues("video", "resolution") }),
  attribute("aspect-ratio", "literal", false, "The shape of the video.", { values: allValues("video", "aspectRatio") }),
  attribute("generate-audio", "literal", false, "Whether Seedance or Wan adds sound. Kling always adds sound and takes no value here.", { values: ["true", "false"] }),
];
const videoNotes = (): string[] => HARYAI_OWN_VIDEO_MODELS.map((model) =>
  `\`${model.capability}\` (${model.name}${model.unlockId === undefined ? "" : `; Unlock on an Endpoint with \`"unlock": true\``}): ${model.resolutions.join(", ")}, ${model.minSeconds} to ${model.maxSeconds} s`
  + (model.refs.image + model.refs.video + model.refs.audio > 0 ? `, up to ${model.refs.image} images, ${model.refs.video} videos and ${model.refs.audio} audio references` : ", frames only, no references") + ".");

const videoOutputs = (filter: (own: OwnModel) => boolean = () => true) => HARYAI_OWN_MODELS.filter((own) => own.kind === "video" && filter(own))
  .flatMap((own) => { const endpoint = haryAiEndpoints[own.model.capability]!; return [endpoint.draftType, ...Object.values(endpoint.mediaBindings).map((binding) => binding.type)]; });
const outputsOf = (kind: Kind) => HARYAI_OWN_MODELS.filter((own) => own.kind === kind)
  .flatMap((own) => { const endpoint = haryAiEndpoints[own.model.capability]!; return [endpoint.draftType, ...Object.values(endpoint.mediaBindings).map((binding) => binding.type)]; });

const port = (kind: Kind) => [{ name: kind, type: blobTypes.blob, summary: `The generated ${kind}, addressed as \`<id>.${kind}\`.` }];
const referenceChild = (roles: readonly GenerationMediaRole[], summary: string): SurfaceChildVocabulary => ({
  tag: "Reference", cardinality: "many", summary,
  attributes: roles.map((role) => blobAttribute(role, false, `The ${role} Artifact this reference contributes.`)),
});

const firstVideo = HARYAI_OWN_VIDEO_MODELS[0]!.capability;
const firstReferenceVideo = HARYAI_OWN_MODELS.find(takesReferences)?.model.capability ?? firstVideo;
const firstImage = HARYAI_OWN_IMAGE_MODELS[0]!.capability;
const firstAudio = HARYAI_AUDIO_MODELS[0]!.capability;

type Surface = { readonly declaration: StructuredSurfaceDeclaration; readonly handler: StructuredSurfaceHandler };

export const haryAiMarkupSurfaces: readonly Surface[] = [
  {
    declaration: {
      name: "text-video", tag: "TextVideo", mode: "structured", outputs: videoOutputs(),
      vocabulary: {
        summary: "Generates one video with a HaryAI video model from a Text prompt alone.",
        attributes: videoAttributes(), ports: port("video"),
        example: `<haryai:TextVideo id="opening" model="${firstVideo}" prompt={direction} duration="5" resolution="720p" aspect-ratio="9:16"/>`,
        notes: [...videoNotes(), "The element accepts no children."],
      },
    },
    handler: decodeTextVideo,
  },
  {
    declaration: {
      name: "frame-video", tag: "FrameVideo", mode: "structured", outputs: videoOutputs(),
      vocabulary: {
        summary: "Generates one video with a HaryAI video model from a Text prompt and the image it opens on, and optionally the one it closes on.",
        attributes: [...videoAttributes(),
          blobAttribute("first-frame", true, "The image Artifact the video opens on."),
          blobAttribute("last-frame", false, "The image Artifact the video closes on.")],
        ports: port("video"),
        example: `<haryai:FrameVideo id="bridge" model="${firstVideo}" prompt={direction} duration="5" first-frame={start.image} last-frame={end.image}/>`,
        notes: ["With a frame, the video takes the frame's proportions.", "The element accepts no children."],
      },
    },
    handler: decodeFrameVideo,
  },
  {
    declaration: {
      name: "reference-video", tag: "ReferenceVideo", mode: "structured", outputs: videoOutputs(takesReferences),
      vocabulary: {
        summary: "Generates one video with a HaryAI video model from a Text prompt and image, video or audio references.",
        attributes: videoAttributes(takesReferences),
        children: [referenceChild(["image", "video", "audio"], "Attaches one Artifact through exactly one of `image`, `video` or `audio`.")],
        ports: port("video"),
        example: `<haryai:ReferenceVideo id="take" model="${firstReferenceVideo}" prompt={direction} duration="8">
  <haryai:Reference image={presenter}/>
  <haryai:Reference audio={voice}/>
</haryai:ReferenceVideo>`,
        notes: ["Requires at least one `Reference`; the model's limits cap each kind."],
      },
    },
    handler: decodeReferenceVideo,
  },
  {
    declaration: {
      name: "image", tag: "Image", mode: "structured", outputs: outputsOf("image"),
      vocabulary: {
        summary: "Generates one picture with a HaryAI image model from a Text prompt and optional reference images.",
        attributes: [
          idAttribute,
          modelAttribute("image", "The HaryAI image model, by its slug (or its HaryAI model id)."),
          promptAttribute("The Text edge describing the picture."),
          attribute("aspect-ratio", "literal", false, "The shape of the picture.", { values: allValues("image", "aspectRatio") }),
          attribute("resolution", "literal", false, "The size band; each model lists its own.", { values: allValues("image", "resolution") }),
          attribute("quality", "literal", false, "GPT-Image only: low, medium or high (high is the quality its listed price assumes).", { values: ["low", "medium", "high"] }),
        ],
        children: [referenceChild(["image"], "Attaches one reference image.")],
        ports: port("image"),
        example: `<haryai:Image id="poster" model="${firstImage}" prompt={brief} aspect-ratio="9:16" resolution="2K">
  <haryai:Reference image={product}/>
</haryai:Image>`,
        notes: HARYAI_OWN_IMAGE_MODELS.map((model) => `\`${model.capability}\` (${model.name}): ${model.sizes.join(", ")}, up to ${model.maxRefs} references.`),
      },
    },
    handler: decodeImage,
  },
  {
    declaration: {
      name: "audio", tag: "Audio", mode: "structured", outputs: outputsOf("audio"),
      vocabulary: {
        summary: "Generates speech, sound effects and music in one track from a Text prompt, optionally guided by voice clips, an image or a video.",
        attributes: [
          idAttribute,
          modelAttribute("audio", "The HaryAI audio model, by its slug (or its HaryAI model id)."),
          promptAttribute("Every line to speak, each speaker's voice, the sound effects and music, with timing such as [1.4s:7.4s]. Refer to voice clips as @Audio 1, @Audio 2 in their order."),
          attribute("output-format", "literal", false, "wav (default) or mp3.", { values: ["wav", "mp3"] }),
        ],
        children: [referenceChild(["audio", "image", "video"], "Up to six voice clips (2 to 30 s each), or one image, or one video with up to six voice clips.")],
        ports: port("audio"),
        example: `<haryai:Audio id="dialogue" model="${firstAudio}" prompt={script} output-format="mp3">
  <haryai:Reference audio={host-voice}/>
</haryai:Audio>`,
        notes: ["One request makes up to 6 minutes of audio.", "With a video Reference the audio is made for that video and runs as long as it."],
      },
    },
    handler: decodeAudio,
  },
  {
    declaration: {
      name: "separate-audio", tag: "SeparateAudio", mode: "structured", outputs: outputsOf("audio"),
      vocabulary: {
        summary: "Splits an audio clip into tracks (voices, sound effects, music) as the prompt asks.",
        attributes: [
          idAttribute,
          modelAttribute("audio", "The HaryAI audio model, by its slug (or its HaryAI model id)."),
          promptAttribute("Which tracks to make, for example \"Separate the voices from everything else\"."),
          blobAttribute("audio", true, "The audio Artifact to split (wav or mp3, 2 to 360 s)."),
          attribute("output-format", "literal", false, "wav (default) or mp3.", { values: ["wav", "mp3"] }),
        ],
        ports: port("audio"),
        example: `<haryai:SeparateAudio id="voices" model="${firstAudio}" prompt={which-tracks} audio={scene.audio}/>`,
        notes: ["`<id>.audio` is the first track returned; every track is kept in the Build Result's generated set."],
      },
    },
    handler: decodeSeparateAudio,
  },
  {
    declaration: {
      name: "dub-video", tag: "DubVideo", mode: "structured", outputs: outputsOf("audio"),
      vocabulary: {
        summary: "Dubs a video's Chinese or English speech into another language, as one audio track as long as the video.",
        attributes: [
          idAttribute,
          modelAttribute("audio", "The HaryAI audio model, by its slug (or its HaryAI model id)."),
          blobAttribute("video", true, "The video Artifact to dub (mp4 or mov, 4 to 360 s)."),
          attribute("language", "literal", true, "The language to dub into.", { values: allValues("audio", "targetLanguage") }),
          attribute("output-format", "literal", false, "wav (default) or mp3.", { values: ["wav", "mp3"] }),
        ],
        ports: port("audio"),
        example: `<haryai:DubVideo id="dub-ja" model="${firstAudio}" video={talk.video} language="ja"/>`,
        notes: ["Mix the dubbed track back over the video with your media operations."],
      },
    },
    handler: decodeDubVideo,
  },
];
