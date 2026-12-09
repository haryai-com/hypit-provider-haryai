import assert from "node:assert/strict";
import test from "node:test";

import { generationTypes } from "@hypit/generation";
import { sealHappyWanRequest } from "@hypit/happywan";
import { sealNanoBananaRequest } from "@hypit/nano-banana";
import { canonicalize } from "@hypit/hypit/protocol";
import type { BlobRef } from "@hypit/hypit/protocol";
import { sealSeedanceRequest } from "@hypit/seedance";

import { createHaryAiProvider } from "../src/provider.js";
import { Resources, context, install } from "./helpers.js";

const SEEDANCE_25 = { module: { name: "@hypit/seedance", version: "1" }, name: "seedance-2.5" } as const;
const HAPPYWAN = { module: { name: "@hypit/happywan", version: "1" }, name: "happywan" } as const;
const NANO = { module: { name: "@hypit/nano-banana", version: "1" }, name: "nano-banana-2" } as const;

type Call = { readonly url: string; readonly method: string; readonly auth?: string; readonly headers: Record<string, string>; readonly body?: unknown };

function fake(answer: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const call: Call = {
      url: String(input), method: init?.method ?? "GET", headers,
      ...(headers.authorization === undefined ? {} : { auth: headers.authorization }),
      ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) } : {}),
    };
    calls.push(call);
    return answer(call, calls.length - 1);
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

const seedanceRequest = (resources: Resources, reference: BlobRef) => canonicalize(sealSeedanceRequest("seedance-2.5", {
  prompt: ["A cat dancing in the rain"], duration: [5], resolution: ["720p"], aspectRatio: ["16:9"],
  generateAudio: [true], webSearch: [false],
  referenceImage: [{ role: "image", artifact: reference, fields: { personReference: false } }],
}));

test("Seedance: submit, poll until succeeded, collect the video without sending the key", async () => {
  const resources = new Resources();
  const reference = await resources.put(new Uint8Array([1, 2, 3]), "image/png");
  const { calls, fetch } = fake((call) => {
    if (call.url.endsWith("/api/v3/contents/generations/tasks")) return Response.json({ id: "cgt-1" });
    if (call.url.endsWith("/tasks/cgt-1")) {
      return calls.filter((c) => c.url.endsWith("/tasks/cgt-1")).length === 1
        ? Response.json({ id: "cgt-1", status: "running" })
        : Response.json({ id: "cgt-1", status: "succeeded", content: { video_url: "https://api.haryai.com/v/abc.mp4" } });
    }
    if (call.url === "https://api.haryai.com/v/abc.mp4") return new Response(new Uint8Array([9, 9]), { headers: { "content-type": "video/mp4" } });
    throw new Error(`unexpected ${call.url}`);
  });
  const provider = createHaryAiProvider({ fetch, pollIntervalMs: 1 });
  const lookup = await install(provider);
  const registered = lookup(SEEDANCE_25);
  assert.equal(registered.kind, "asynchronous");
  if (registered.kind !== "asynchronous") return;
  const checkpoints: unknown[] = [];
  const ctx = context(SEEDANCE_25, generationTypes.videoSet, seedanceRequest(resources, reference), resources, checkpoints);

  const started = await registered.endpoint.start(ctx);
  assert.equal(started.status, "pending");
  assert.equal(calls[0]!.auth, "Bearer test-key");
  assert.equal((calls[0]!.body as { model: string }).model, "doubao-seedance-2-5-260628");
  assert.equal((calls[0]!.body as { content: { image_url?: { url: string } }[] }).content[1]!.image_url!.url, "data:image/png;base64,AQID");
  assert.equal(checkpoints.length, 1);
  if (started.status !== "pending") return;

  const running = await registered.endpoint.poll({ ...ctx, handle: started.handle });
  assert.equal(running.status, "pending");
  const ready = await registered.endpoint.poll({ ...ctx, handle: started.handle });
  assert.equal(ready.status, "ready");
  if (ready.status !== "ready") return;
  const collected = await registered.endpoint.collect!({ ...ctx, handle: ready.handle });
  assert.equal(collected.status, "completed");
  assert.equal(calls.at(-1)!.auth, undefined, "the result link gets no key");
  if (collected.status !== "completed") return;
  const videos = (collected.result.value as unknown as { value: { videos: BlobRef[] } }).value.videos;
  assert.equal(videos[0]!.mediaType, "video/mp4");
});

test("Unlock Endpoint sends the dreamina model", async () => {
  const resources = new Resources();
  const reference = await resources.put(new Uint8Array([1]), "image/png");
  const { calls, fetch } = fake(() => Response.json({ id: "cgt-2" }));
  const lookup = await install(createHaryAiProvider({ fetch, unlock: true }));
  const registered = lookup(SEEDANCE_25);
  if (registered.kind !== "asynchronous") throw new Error("expected async");
  await registered.endpoint.start(context(SEEDANCE_25, generationTypes.videoSet, seedanceRequest(resources, reference), resources));
  assert.equal((calls[0]!.body as { model: string }).model, "dreamina-seedance-2-5-260628");
});

test("a low balance fails the submit with HaryAI's code", async () => {
  const resources = new Resources();
  const reference = await resources.put(new Uint8Array([1]), "image/png");
  const { fetch } = fake(() => Response.json(
    { error: { message: "user quota is not enough", type: "new_api_error", code: "insufficient_user_quota" } }, { status: 403 }));
  const lookup = await install(createHaryAiProvider({ fetch }));
  const registered = lookup(SEEDANCE_25);
  if (registered.kind !== "asynchronous") throw new Error("expected async");
  const outcome = await registered.endpoint.start(context(SEEDANCE_25, generationTypes.videoSet, seedanceRequest(resources, reference), resources));
  assert.equal(outcome.status, "failed");
  if (outcome.status !== "failed") return;
  assert.equal(outcome.failure.code, "insufficient_user_quota");
  assert.match(outcome.failure.message, /top up/u);
});

test("HappyWan: async submit header, moderation failure keeps the code and hides links", async () => {
  const resources = new Resources();
  const { calls, fetch } = fake((call) => {
    if (call.url.endsWith("/video-synthesis")) return Response.json({ output: { task_id: "t-1", task_status: "PENDING" }, request_id: "r" });
    return Response.json({ output: { task_id: "t-1", task_status: "FAILED", code: "DataInspectionFailed", message: "see https://x.example/secret" } });
  });
  const lookup = await install(createHaryAiProvider({ fetch }));
  const registered = lookup(HAPPYWAN);
  if (registered.kind !== "asynchronous") throw new Error("expected async");
  const ctx = context(HAPPYWAN, generationTypes.videoSet, canonicalize(sealHappyWanRequest("happywan", {
    prompt: ["A long take"], duration: [10], resolution: ["480p"],
  })), resources);
  const started = await registered.endpoint.start(ctx);
  assert.equal(started.status, "pending");
  assert.equal(calls[0]!.headers["x-dashscope-async"], "enable");
  assert.deepEqual(calls[0]!.body, { model: "happywan", input: { prompt: "A long take" }, parameters: { resolution: "480P", duration: 10 } });
  if (started.status !== "pending") return;
  const failed = await registered.endpoint.poll({ ...ctx, handle: started.handle });
  assert.equal(failed.status, "failed");
  if (failed.status !== "failed") return;
  assert.equal(failed.failure.code, "DataInspectionFailed");
  assert.doesNotMatch(failed.failure.message, /x\.example/u);
  assert.equal(calls[1]!.url, "https://api.haryai.com/api/v1/tasks/t-1");
});

test("Nano Banana 2: one call, the inline image is stored with its real type", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
  const { calls, fetch } = fake(() => Response.json({ data: [{ b64_json: png }] }));
  const lookup = await install(createHaryAiProvider({ fetch }));
  const registered = lookup(NANO);
  assert.equal(registered.kind, "immediate");
  if (registered.kind !== "immediate") return;
  const resources = new Resources();
  const result = await registered.handler(context(NANO, generationTypes.imageSet, canonicalize(sealNanoBananaRequest("nano-banana-2", {
    prompt: ["A red cup"], aspectRatio: ["16:9"], resolution: ["1K"], outputFormat: ["jpg"],
  })), resources));
  assert.equal(calls[0]!.url, "https://api.haryai.com/v1/images/generations");
  assert.deepEqual(calls[0]!.body, {
    model: "gemini-3.1-flash-image", prompt: "A red cup", aspect_ratio: "16:9", image_size: "1K", response_format: "b64_json", n: 1,
  });
  const images = (result.value as unknown as { value: { images: BlobRef[] } }).value.images;
  assert.equal(images[0]!.mediaType, "image/png");
});

test("pricing reads the key's /v1/models, or the public list without a key", async () => {
  const entry = {
    id: "doubao-seedance-2-5-260628", name: "Seedance 2.5", discountPercent: 12,
    price: { unit: "USD per second of 16:9 output, no reference video", perSecond: { "720p": 0.2034 } },
    officialPrice: { unit: "USD per second of 16:9 output, no reference video", perSecond: { "720p": 0.2311 } },
  };
  const { calls, fetch } = fake((call) => call.url.endsWith("/v1/models")
    ? Response.json({ data: [entry], object: "list" })
    : Response.json({ models: [entry] }));
  const provider = createHaryAiProvider({ fetch });
  const request = { capability: SEEDANCE_25, returns: generationTypes.videoSet, constraints: canonicalize({}) };
  const withKey = await provider.readPricing!({ request, credentials: async () => ({ apiKey: { secret: "test-key" } }) });
  assert.equal(calls[0]!.url, "https://api.haryai.com/v1/models");
  assert.match(withKey[0]!.summary!, /720p \$0\.2034 \(official \$0\.2311\)/u);
  assert.match(withKey[0]!.summary!, /12% off/u);
  const noKey = await provider.readPricing!({ request, credentials: async () => ({}) });
  assert.equal(calls[1]!.url, "https://haryai.com/models.json");
  assert.equal(calls[1]!.auth, undefined);
  assert.equal(noKey[0]!.source, "https://haryai.com/models.json");
});
