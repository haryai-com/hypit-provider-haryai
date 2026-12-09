import type { GenerationWireMapping } from "@hypit/generation";
import type { ModuleRef } from "@hypit/hypit/protocol";

import { HARYAI_IMAGE_MODELS, HARYAI_VIDEO_MODELS } from "./catalog.js";
import type { HaryAiImageModel, HaryAiVideoModel } from "./catalog.js";

/** How each Hypit model's ports are named in the HaryAI request it becomes. */
export type HaryAiProtocol = "ark" | "dashscope" | "image";

export type HaryAiMapping = GenerationWireMapping & {
  readonly protocol: HaryAiProtocol;
  readonly model: HaryAiVideoModel | HaryAiImageModel;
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

/**
 * One mapping per capability for one Endpoint. `unlock` selects each Seedance
 * version's Unlock model (fewer content limits, a smaller discount); it is the
 * Endpoint's choice, made in the Runtime Profile, never per request.
 */
export function haryAiMappings(unlock: boolean): readonly HaryAiMapping[] {
  return [
    ...HARYAI_VIDEO_MODELS.map((model): HaryAiMapping => ({
      capability: { module: moduleRef(model.module), name: model.capability },
      result: "video",
      routes: [{ model: unlock && model.unlockId !== undefined ? model.unlockId : model.id }],
      fields: model.protocol === "ark" ? arkFields : dashscopeFields,
      protocol: model.protocol,
      model,
    })),
    ...HARYAI_IMAGE_MODELS.map((model): HaryAiMapping => ({
      capability: { module: moduleRef(model.module), name: model.capability },
      result: "image",
      routes: [{ model: model.id }],
      fields: imageFields,
      protocol: "image",
      model,
    })),
  ];
}
