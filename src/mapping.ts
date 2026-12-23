import type { GenerationWireMapping } from "@hypit/generation";
import type { ModuleRef } from "@hypit/hypit/protocol";

import { HARYAI_AUDIO_MODELS, HARYAI_IMAGE_MODELS, HARYAI_MODULE, HARYAI_OWN_IMAGE_MODELS, HARYAI_OWN_VIDEO_MODELS, HARYAI_VIDEO_MODELS } from "./catalog.js";
import type { HaryAiAudioModel, HaryAiImageModel, HaryAiOwnImageModel, HaryAiOwnVideoModel, HaryAiVideoModel } from "./catalog.js";

/** How each Hypit model's ports are named in the HaryAI request it becomes. */
export type HaryAiProtocol = "ark" | "dashscope" | "image" | "audio";

export type HaryAiMapping = GenerationWireMapping & {
  readonly protocol: HaryAiProtocol;
  /** A model of a Hypit package (official), or of this package's own module. */
  readonly own: boolean;
  readonly model: HaryAiVideoModel | HaryAiImageModel | HaryAiOwnVideoModel | HaryAiOwnImageModel | HaryAiAudioModel;
};

const moduleRef = (name: string): ModuleRef => ({ name, version: "1" });

/**
 * Seedance in ModelArk's format. Media ports become `content` items with their
 * `role`; routes.ts builds that array from these fields. `personReference` is
 * required on Seedance's visual references; HaryAI's request has no field for
 * it, so the resolver receives it and sends nothing.
 */
const arkFields = {
  prompt: { as: "value", field: "text" },
  firstFrame: { as: "url", field: "first_frame", resourceFields: ["personReference"] },
  lastFrame: { as: "url", field: "last_frame", resourceFields: ["personReference"] },
  referenceImage: { as: "urlArray", field: "reference_image", resourceFields: ["personReference"] },
  referenceVideo: { as: "urlArray", field: "reference_video", resourceFields: ["personReference"] },
  referenceAudio: { as: "urlArray", field: "reference_audio" },
  resolution: { as: "value", field: "resolution" },
  aspectRatio: { as: "value", field: "ratio" },
  duration: { as: "value", field: "duration" },
  generateAudio: { as: "value", field: "generate_audio" },
  webSearch: { as: "value", field: "web_search" },
} as const satisfies GenerationWireMapping["fields"];

/**
 * HappyWan in Alibaba Model Studio's format: media become `input.media` items
 * `{ type, url }`; the rest are `parameters`. The Hypit model's own default
 * duration is -1 (the model picks the length), while HaryAI's is 5 seconds, so
 * an omitted duration is sent as -1 to keep the author's meaning.
 */
const dashscopeFields = {
  prompt: { as: "value", field: "prompt" },
  firstFrame: { as: "url", field: "first_frame" },
  lastFrame: { as: "url", field: "last_frame" },
  referenceImage: { as: "urlArray", field: "reference_image" },
  referenceVideo: { as: "urlArray", field: "reference_video" },
  referenceAudio: { as: "urlArray", field: "reference_audio" },
  referenceTaskType: { as: "value", field: "reference_task_type" },
  resolution: { as: "value", field: "resolution" },
  aspectRatio: { as: "value", field: "ratio" },
  duration: { as: "value", field: "duration", whenAbsent: -1 },
  generateAudio: { as: "value", field: "audio" },
  returnLastFrame: { as: "value", field: "return_last_frame" },
  outputFormat: { as: "value", field: "output_format" },
  watermark: { as: "value", field: "watermark" },
} as const satisfies GenerationWireMapping["fields"];

/** Nano Banana through the OpenAI Images request HaryAI serves for it. */
const imageFields = {
  prompt: { as: "value", field: "prompt" },
  images: { as: "urlArray", field: "image" },
  aspectRatio: { as: "value", field: "aspect_ratio" },
  resolution: { as: "value", field: "image_size" },
  outputFormat: { as: "value", field: "output_format" },
} as const satisfies GenerationWireMapping["fields"];

/** This package's own video models, in their vendor's format; only the ports each model declares. */
function ownVideoFields(model: HaryAiOwnVideoModel): GenerationWireMapping["fields"] {
  const dashscope = model.protocol === "dashscope";
  return {
    prompt: { as: "value", field: dashscope ? "prompt" : "text" },
    firstFrame: { as: "url", field: "first_frame" },
    lastFrame: { as: "url", field: "last_frame" },
    ...(model.refs.image > 0 ? { referenceImage: { as: "urlArray", field: "reference_image" } } : {}),
    ...(model.refs.video > 0 ? { referenceVideo: { as: "urlArray", field: "reference_video" } } : {}),
    ...(model.refs.audio > 0 ? { referenceAudio: { as: "urlArray", field: "reference_audio" } } : {}),
    resolution: { as: "value", field: "resolution" },
    aspectRatio: { as: "value", field: "ratio" },
    // Model Studio's "the model picks the length" is -1; HaryAI's default is 5 seconds.
    duration: { as: "value", field: "duration", ...(dashscope ? { whenAbsent: -1 } : {}) },
    ...(model.generateAudio ? { generateAudio: { as: "value", field: dashscope ? "audio" : "generate_audio" } } : {}),
  };
}

/** This package's own image models: routes.ts turns ratio and size into each dialect's fields. */
function ownImageFields(model: HaryAiOwnImageModel): GenerationWireMapping["fields"] {
  return {
    prompt: { as: "value", field: "prompt" },
    images: { as: "urlArray", field: "image" },
    aspectRatio: { as: "value", field: "aspect_ratio" },
    resolution: { as: "value", field: "image_size" },
    ...(model.dialect === "openai" ? { quality: { as: "value", field: "quality" } } : {}),
  };
}

/** Seed Audio's ports; routes.ts builds Ark's `content` array and `dubbing_config` from them. */
const audioFields = {
  prompt: { as: "value", field: "text" },
  referenceAudio: { as: "urlArray", field: "reference_audio" },
  referenceImage: { as: "urlArray", field: "reference_image" },
  referenceVideo: { as: "urlArray", field: "reference_video" },
  separateAudio: { as: "urlArray", field: "separate_audio" },
  dubbingVideo: { as: "urlArray", field: "dubbing_video" },
  targetLanguage: { as: "value", field: "target_language" },
  outputFormat: { as: "value", field: "output_format" },
} as const satisfies GenerationWireMapping["fields"];

/**
 * One mapping per capability for one Endpoint. `unlock` selects each model's
 * Unlock (fewer content limits, a smaller discount) where it has one; it is
 * the Endpoint's choice, made in the Runtime Profile, never per request.
 * Kling's two editions are two models, picked per request.
 */
export function haryAiMappings(unlock: boolean): readonly HaryAiMapping[] {
  const send = (model: { readonly id: string; readonly unlockId?: string }) => (unlock && model.unlockId !== undefined ? model.unlockId : model.id);
  const own = moduleRef(HARYAI_MODULE);
  return [
    ...HARYAI_VIDEO_MODELS.map((model): HaryAiMapping => ({
      capability: { module: moduleRef(model.module), name: model.capability },
      result: "video",
      routes: [{ model: send(model) }],
      fields: model.protocol === "ark" ? arkFields : dashscopeFields,
      protocol: model.protocol,
      own: false,
      model,
    })),
    ...HARYAI_IMAGE_MODELS.map((model): HaryAiMapping => ({
      capability: { module: moduleRef(model.module), name: model.capability },
      result: "image",
      routes: [{ model: model.id }],
      fields: imageFields,
      protocol: "image",
      own: false,
      model,
    })),
    ...HARYAI_OWN_VIDEO_MODELS.map((model): HaryAiMapping => ({
      capability: { module: own, name: model.capability },
      result: "video",
      routes: [{ model: send(model) }],
      fields: ownVideoFields(model),
      protocol: model.protocol,
      own: true,
      model,
    })),
    ...HARYAI_OWN_IMAGE_MODELS.map((model): HaryAiMapping => ({
      capability: { module: own, name: model.capability },
      result: "image",
      routes: [{ model: model.id }],
      fields: ownImageFields(model),
      protocol: "image",
      own: true,
      model,
    })),
    ...HARYAI_AUDIO_MODELS.map((model): HaryAiMapping => ({
      capability: { module: own, name: model.capability },
      result: "audio",
      routes: [{ model: send(model) }],
      fields: audioFields,
      protocol: "audio",
      own: true,
      model,
    })),
  ];
}
