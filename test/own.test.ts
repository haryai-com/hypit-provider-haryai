import assert from "node:assert/strict";
import test from "node:test";

import { generationTypes } from "@hypit/generation";
import { canonicalize } from "@hypit/hypit/protocol";
import type { BlobRef, CanonicalValue } from "@hypit/hypit/protocol";

import { HARYAI_MODULE } from "../src/catalog.js";
import { haryAiMappings } from "../src/mapping.js";
import { HARYAI_OWN_MODELS, sealHaryAiRequest } from "../src/models.js";
import { createHaryAiProvider } from "../src/provider.js";
import { haryAiRoutes } from "../src/routes.js";
import { Resources, context, install } from "./helpers.js";

// This package's own models: everything HaryAI sells that no Hypit package defines.

const blob = (resource: string, mediaType: string): BlobRef => ({ kind: "blob", resource: resource as BlobRef["resource"], size: 3, mediaType });
const image = blob("res_a", "image/png");
const resolve = async (artifact: { resource: string; mediaType: string }) => `data:${artifact.mediaType};base64,${artifact.resource}`;
const route = (unlock: boolean, name: string) => haryAiRoutes(unlock).find((r) => r.capability.module.name === HARYAI_MODULE && r.capability.name === name)!;
const c = (request: unknown) => request as CanonicalValue;
const compile = async (unlock: boolean, name: string, ports: Parameters<typeof sealHaryAiRequest>[1]) => {
  const prepared = route(unlock, name).prepare(c(sealHaryAiRequest(name, ports)));
  return { path: prepared.path, body: await prepared.compile(resolve) };
};
const capability = (name: string) => ({ module: { name: HARYAI_MODULE, version: "1" }, name });

test("every video, image and audio model of the module is served, standard and Unlock", () => {
  const names = HARYAI_OWN_MODELS.map((own) => own.model.capability);
  for (const expected of ["seedance-2-5-flash", "seedance-2-6-flash", "seedance-2-6-flash-unlock", "wan-3-0", "kling-4-5-preview", "kling-4-5-preview-unlock", "nano-banana-3", "nano-banana-2-1",
    "gpt-image-2-6-sunburst", "gpt-image-2-6-flare", "seedream-5-5", "seed-audio-1-5"]) {
    assert.ok(names.includes(expected), expected);
  }
  const ids = (unlock: boolean) => Object.fromEntries(haryAiMappings(unlock).filter((m) => m.own).map((m) => [m.capability.name, m.routes[0]!.model]));
  assert.equal(ids(false)["seedance-2-5-flash"], "doubao-seedance-2-5-flash-261115");
  assert.equal(ids(true)["seedance-2-5-flash"], "dreamina-seedance-2-5-flash-261115");
  assert.equal(ids(false)["seed-audio-1-5"], "doubao-seed-audio-1-5-261128");
  assert.equal(ids(true)["seed-audio-1-5"], "dola-seed-audio-1-5-261128");
  // Published as two models, and kept so: the same on either Endpoint.
  for (const unlock of [false, true]) {
    assert.equal(ids(unlock)["seedance-2-6-flash"], "doubao-seedance-2-6-flash-261215");
    assert.equal(ids(unlock)["seedance-2-6-flash-unlock"], "dreamina-seedance-2-6-flash-261215");
  }
  // Kling's two editions are two models, the same on either Endpoint.
  for (const unlock of [false, true]) {
    assert.equal(ids(unlock)["kling-4-5-preview"], "kling-4.5-preview-cn");
    assert.equal(ids(unlock)["kling-4-5-preview-unlock"], "kling-4.5-preview");
  }
});

test("Seedance 2.6 Flash Unlock takes 480p", async () => {
  const { body } = await compile(false, "seedance-2-6-flash-unlock", { prompt: ["A paper boat"], duration: [5], resolution: ["480p"], aspectRatio: ["16:9"], generateAudio: [true] });
  assert.equal((body as { model: string }).model, "dreamina-seedance-2-6-flash-261215");
  assert.equal((body as { resolution: string }).resolution, "480p");
});

test("Seedance 2.5 Flash: a ModelArk task with role-tagged references", async () => {
  const { body } = await compile(true, "seedance-2-5-flash", {
    prompt: ["A product turns on a plinth"], duration: [6], resolution: ["480p"], aspectRatio: ["9:16"], generateAudio: [true],
    referenceImage: [{ role: "image", artifact: image }],
    referenceAudio: [{ role: "audio", artifact: blob("res_v", "audio/mpeg") }],
  });
  assert.deepEqual(body, {
    model: "dreamina-seedance-2-5-flash-261115",
    content: [
      { type: "text", text: "A product turns on a plinth" },
      { type: "image_url", image_url: { url: "data:image/png;base64,res_a" }, role: "reference_image" },
      { type: "audio_url", audio_url: { url: "data:audio/mpeg;base64,res_v" }, role: "reference_audio" },
    ],
    resolution: "480p", ratio: "9:16", duration: 6, generate_audio: true,
  });
});

test("Kling: frames only, the length optional, no audio switch", async () => {
  const { body } = await compile(false, "kling-4-5-preview-unlock", {
    prompt: ["The kite climbs"], resolution: ["1080p"],
    firstFrame: [{ role: "image", artifact: image }], lastFrame: [{ role: "image", artifact: blob("res_b", "image/jpeg") }],
  });
  assert.deepEqual(body, {
    model: "kling-4.5-preview",
    content: [
      { type: "text", text: "The kite climbs" },
      { type: "image_url", image_url: { url: "data:image/png;base64,res_a" }, role: "first_frame" },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,res_b" }, role: "last_frame" },
    ],
    resolution: "1080p",
  });
  assert.throws(() => sealHaryAiRequest("kling-4-5-preview", { prompt: ["x"], duration: [50] }));
  assert.throws(() => sealHaryAiRequest("kling-4-5-preview", { prompt: ["x"], resolution: ["720p"] }));
  assert.throws(() => sealHaryAiRequest("kling-4-5-preview", { prompt: ["x"], referenceImage: [{ role: "image", artifact: image }] }));
  assert.throws(() => sealHaryAiRequest("kling-4-5-preview", { prompt: ["x"], generateAudio: [false] }));
  assert.throws(() => sealHaryAiRequest("kling-4-5-preview", { prompt: ["x"], lastFrame: [{ role: "image", artifact: image }] }));
  assert.throws(() => sealHaryAiRequest("seedance-2-5-flash", { prompt: ["x"], duration: [5], resolution: ["1080p"] }));
  assert.throws(() => sealHaryAiRequest("seedance-2-5-flash", { prompt: ["x"] }), "Seedance needs a duration");
});

test("Wan 3.0: Model Studio's body, only the fields HaryAI takes for it", async () => {
  const { body } = await compile(false, "wan-3-0", {
    prompt: ["A tram rounds the corner"], duration: [6], resolution: ["720p"], aspectRatio: ["9:16"], generateAudio: [false],
    referenceImage: [{ role: "image", artifact: image }],
  });
  assert.deepEqual(body, {
    model: "wan3.0-video",
    input: { prompt: "A tram rounds the corner", media: [{ type: "reference_image", url: "data:image/png;base64,res_a" }] },
    parameters: { resolution: "720P", ratio: "9:16", duration: 6, audio: false },
  });
  // No length: the model picks it.
  assert.deepEqual((await compile(true, "wan-3-0", { prompt: ["x"] })).body, { model: "wan3.0-video", input: { prompt: "x" }, parameters: { duration: -1 } });
  assert.throws(() => sealHaryAiRequest("wan-3-0", { prompt: ["x"], duration: [31] }));
  assert.throws(() => sealHaryAiRequest("wan-3-0", { prompt: ["x"], firstFrame: [{ role: "image", artifact: image }], referenceImage: [{ role: "image", artifact: image }] }));
});

test("Nano Banana 3 and 2.1: aspect ratio and size on /v1/images/generations", async () => {
  const { path, body } = await compile(false, "nano-banana-3", {
    prompt: ["A poster that reads SALE"], aspectRatio: ["16:9"], resolution: ["4K"], images: [{ role: "image", artifact: image }],
  });
  assert.equal(path, "/v1/images/generations");
  assert.deepEqual(body, {
    model: "gemini-nano-banana-3", prompt: "A poster that reads SALE", image: ["data:image/png;base64,res_a"],
    aspect_ratio: "16:9", image_size: "4K", response_format: "b64_json", n: 1,
  });
  assert.equal((await compile(false, "nano-banana-2-1", { prompt: ["x"] })).body.model, "gemini-nano-banana-2.1");
  assert.throws(() => sealHaryAiRequest("nano-banana-3", { prompt: ["x"], resolution: ["8K"] }));
});

test("Seedream 5.5: pixels for a ratio, the size name alone otherwise", async () => {
  const withRatio = await compile(false, "seedream-5-5", { prompt: ["Tea"], aspectRatio: ["16:9"], resolution: ["1.5K"], images: [{ role: "image", artifact: image }] });
  assert.match(String(withRatio.body.size), /^\d+x\d+$/u);
  assert.deepEqual(withRatio.body.image, ["data:image/png;base64,res_a"]);
  assert.equal(withRatio.body.model, "dola-seedream-5-5-261028");
  const tierOnly = await compile(false, "seedream-5-5", { prompt: ["Tea"], resolution: ["1K"] });
  assert.equal(tierOnly.body.size, "1K");
});

test("GPT-Image 2.6: generations without references, edits with them", async () => {
  const plain = await compile(false, "gpt-image-2-6-sunburst", { prompt: ["Tea"], aspectRatio: ["3:2"], resolution: ["1K"], quality: ["high"] });
  assert.equal(plain.path, "/v1/images/generations");
  assert.deepEqual(plain.body, { model: "gpt-image-2.6-sunburst", prompt: "Tea", size: "1248x832", quality: "high", n: 1 });
  const edit = await compile(false, "gpt-image-2-6-flare", { prompt: ["Make it red"], images: [{ role: "image", artifact: image }] });
  assert.equal(edit.path, "/v1/images/edits");
  assert.equal(edit.body.model, "gpt-image-2.6-flare");
});

test("Seed Audio: text, separation and dubbing are one model's tasks", async () => {
  const t2a = await compile(false, "seed-audio-1-5", { prompt: ["Rain and a line"], outputFormat: ["mp3"], referenceAudio: [{ role: "audio", artifact: blob("res_v", "audio/wav") }] });
  assert.deepEqual(t2a.body, {
    model: "doubao-seed-audio-1-5-261128",
    content: [{ type: "text", text: "Rain and a line" }, { type: "audio_url", audio_url: { url: "data:audio/wav;base64,res_v" }, role: "reference_audio" }],
    output_format: "mp3",
  });
  const split = await compile(true, "seed-audio-1-5", { prompt: ["Voices apart"], separateAudio: [{ role: "audio", artifact: blob("res_s", "audio/mpeg") }] });
  assert.equal(split.body.model, "dola-seed-audio-1-5-261128");
  assert.deepEqual((split.body.content as { role?: string }[]).map((item) => item.role), [undefined, "separate_audio"]);
  const dub = await compile(false, "seed-audio-1-5", { dubbingVideo: [{ role: "video", artifact: blob("res_d", "video/mp4") }], targetLanguage: ["ja"] });
  assert.deepEqual(dub.body, {
    model: "doubao-seed-audio-1-5-261128",
    content: [{ type: "video_url", video_url: { url: "data:video/mp4;base64,res_d" }, role: "dubbing_video" }],
    dubbing_config: { target_language: "ja" },
  });
  // Tasks that can't share a request, a dubbing without its language, a request with nothing to make.
  assert.throws(() => sealHaryAiRequest("seed-audio-1-5", { prompt: ["x"], dubbingVideo: [{ role: "video", artifact: blob("res_d", "video/mp4") }], targetLanguage: ["ja"] }));
  assert.throws(() => sealHaryAiRequest("seed-audio-1-5", { dubbingVideo: [{ role: "video", artifact: blob("res_d", "video/mp4") }] }));
  assert.throws(() => sealHaryAiRequest("seed-audio-1-5", { prompt: ["x"], referenceImage: [{ role: "image", artifact: image }], referenceAudio: [{ role: "audio", artifact: blob("res_v", "audio/wav") }] }));
  assert.throws(() => sealHaryAiRequest("seed-audio-1-5", { outputFormat: ["mp3"] }));
  assert.throws(() => sealHaryAiRequest("seed-audio-1-5", { prompt: ["x"], targetLanguage: ["xx"] }));
});

type Call = { readonly url: string; readonly method: string; readonly body?: unknown; readonly form?: FormData };
function fake(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input), method: init?.method ?? "GET",
      ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
      ...(init?.body instanceof FormData ? { form: init.body } : {}),
    };
    calls.push(call);
    return answer(call);
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

test("GPT-Image edits go as multipart image[] files", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
  const { calls, fetch } = fake(() => Response.json({ data: [{ b64_json: png }] }));
  const lookup = await install(createHaryAiProvider({ fetch }));
  const registered = lookup(capability("gpt-image-2-6-flare"));
  if (registered.kind !== "immediate") throw new Error("expected immediate");
  const resources = new Resources();
  const reference = await resources.put(new Uint8Array([1, 2, 3]), "image/png");
  const result = await registered.handler(context(capability("gpt-image-2-6-flare"), generationTypes.imageSet, canonicalize(sealHaryAiRequest("gpt-image-2-6-flare", {
    prompt: ["Make it red"], resolution: ["1K"], images: [{ role: "image", artifact: reference }],
  })), resources));
  assert.equal(calls[0]!.url, "https://api.haryai.com/v1/images/edits");
  const form = calls[0]!.form!;
  assert.equal(form.get("model"), "gpt-image-2.6-flare");
  assert.equal(form.get("size"), "1024x1024");
  const file = form.getAll("image[]")[0] as Blob;
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3]);
  assert.equal((result.value as unknown as { value: { images: BlobRef[] } }).value.images.length, 1);
});

test("Seed Audio: one synchronous call, every returned track stored in order", async () => {
  const { calls, fetch } = fake((call) => {
    if (call.url.endsWith("/api/v3/contents/generations")) {
      return Response.json({ id: "a-1", content: { audios: [{ url: "https://cdn.example/a.mp3" }, { url: "https://cdn.example/b.mp3" }] } });
    }
    return new Response(new Uint8Array([7]), { headers: { "content-type": "audio/mpeg" } });
  });
  const lookup = await install(createHaryAiProvider({ fetch, unlock: true }));
  const registered = lookup(capability("seed-audio-1-5"));
  if (registered.kind !== "immediate") throw new Error("expected immediate");
  const resources = new Resources();
  const result = await registered.handler(context(capability("seed-audio-1-5"), generationTypes.audioSet, canonicalize(sealHaryAiRequest("seed-audio-1-5", {
    prompt: ["Separate the voices"], separateAudio: [{ role: "audio", artifact: await resources.put(new Uint8Array([1]), "audio/mpeg") }], outputFormat: ["mp3"],
  })), resources));
  assert.equal(calls[0]!.url, "https://api.haryai.com/api/v3/contents/generations");
  assert.equal((calls[0]!.body as { model: string }).model, "dola-seed-audio-1-5-261128");
  const audios = (result.value as unknown as { value: { audios: BlobRef[] } }).value.audios;
  assert.deepEqual(audios.map((a) => a.mediaType), ["audio/mpeg", "audio/mpeg"]);
});
