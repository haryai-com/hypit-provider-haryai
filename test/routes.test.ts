import assert from "node:assert/strict";
import test from "node:test";

import { assertMappingCoversPorts } from "@hypit/generation";
import { happywanPorts, sealHappyWanRequest } from "@hypit/happywan";
import { nanoBananaPorts, sealNanoBananaRequest } from "@hypit/nano-banana";
import type { BlobRef, CanonicalValue } from "@hypit/hypit/protocol";
import { seedancePorts, sealSeedanceRequest } from "@hypit/seedance";

import { haryAiMappings } from "../src/mapping.js";
import { HARYAI_OWN_MODELS } from "../src/models.js";
import { haryAiRoutes } from "../src/routes.js";

const image: BlobRef = { kind: "blob", resource: "res_a" as BlobRef["resource"], size: 3, mediaType: "image/png" };
const resolve = async (artifact: { resource: string }) => `data:image/png;base64,${artifact.resource}`;
const route = (unlock: boolean, module: string, name: string) =>
  haryAiRoutes(unlock).find((r) => r.capability.module.name === module && r.capability.name === name)!;
const c = (request: unknown) => request as CanonicalValue;
const supports = (r: ReturnType<typeof route>, request: unknown) =>
  r.supports({ capability: r.capability, returns: r.returns, constraints: c(request) });

const seedanceBase = { duration: [5], resolution: ["720p"], aspectRatio: ["16:9"], generateAudio: [true], webSearch: [false] };

test("every mapping covers its Hypit model's ports, standard and Unlock", () => {
  const tables = { ...seedancePorts, ...happywanPorts, ...nanoBananaPorts,
    ...Object.fromEntries(HARYAI_OWN_MODELS.map((own) => [own.model.capability, own.ports])) };
  for (const unlock of [false, true]) {
    for (const mapping of haryAiMappings(unlock)) {
      assertMappingCoversPorts(tables[mapping.capability.name as keyof typeof tables], mapping);
    }
  }
});

test("each capability sends HaryAI's own model id; unlock picks the Unlock model", () => {
  const ids = (unlock: boolean) => Object.fromEntries(haryAiMappings(unlock).filter((m) => !m.own).map((m) => [m.capability.name, m.routes[0]!.model]));
  assert.deepEqual(ids(false), {
    "seedance-2": "doubao-seedance-2-0-260128",
    "seedance-2-fast": "doubao-seedance-2-0-fast-260128",
    "seedance-2-mini": "doubao-seedance-2-0-mini-260615",
    "seedance-2.5": "doubao-seedance-2-5-260628",
    happywan: "happywan",
    "nano-banana-2": "gemini-3.1-flash-image",
  });
  assert.equal(ids(true)["seedance-2.5"], "dreamina-seedance-2-5-260628");
  assert.equal(ids(true).happywan, "happywan-unlock");
});

test("Seedance becomes a ModelArk task with role-tagged content", async () => {
  const r = route(false, "@hypit/seedance", "seedance-2.5");
  const request = sealSeedanceRequest("seedance-2.5", {
    ...seedanceBase,
    prompt: ["A product turns on a plinth"],
    referenceImage: [{ role: "image", artifact: image, fields: { personReference: true } }],
  });
  assert.deepEqual(await r.prepare(c(request)).compile(resolve), {
    model: "doubao-seedance-2-5-260628",
    content: [
      { type: "text", text: "A product turns on a plinth" },
      { type: "image_url", image_url: { url: "data:image/png;base64,res_a" }, role: "reference_image" },
    ],
    resolution: "720p", ratio: "16:9", duration: 5, generate_audio: true,
  });
});

test("first and last frames keep their roles and order", async () => {
  const r = route(true, "@hypit/seedance", "seedance-2-fast");
  const request = sealSeedanceRequest("seedance-2-fast", {
    ...seedanceBase,
    prompt: ["Turn to camera"],
    firstFrame: [{ role: "image", artifact: image, fields: { personReference: true } }],
    lastFrame: [{ role: "image", artifact: { ...image, resource: "res_b" as BlobRef["resource"] }, fields: { personReference: false } }],
  });
  const body = await r.prepare(c(request)).compile(resolve);
  assert.equal(body.model, "dreamina-seedance-2-0-fast-260128");
  assert.deepEqual((body.content as { role?: string }[]).map((item) => item.role), [undefined, "first_frame", "last_frame"]);
});

test("what HaryAI doesn't offer is refused before upload", () => {
  const seedance2 = route(false, "@hypit/seedance", "seedance-2");
  const fourK = supports(seedance2, sealSeedanceRequest("seedance-2", { ...seedanceBase, prompt: ["x"], resolution: ["4k"] }));
  assert.equal(fourK.status, "unsupported");
  assert.match(fourK.status === "unsupported" ? fourK.reason : "", /not 4k/u);

  const search = supports(seedance2, sealSeedanceRequest("seedance-2", { ...seedanceBase, prompt: ["x"], webSearch: [true] }));
  assert.equal(search.status, "unsupported");

  const mini = route(false, "@hypit/seedance", "seedance-2-mini");
  const ok = supports(mini, sealSeedanceRequest("seedance-2-mini", { ...seedanceBase, prompt: ["x"] }));
  assert.equal(ok.status, "supported");

  const nano = route(false, "@hypit/nano-banana", "nano-banana-2");
  const tall = supports(nano, sealNanoBananaRequest("nano-banana-2", {
    prompt: ["x"], aspectRatio: ["1:4"], resolution: ["1K"], outputFormat: ["png"],
  }));
  assert.equal(tall.status, "unsupported");
});

test("HappyWan becomes a Model Studio task; an omitted duration keeps the model's -1", async () => {
  const r = route(false, "@hypit/happywan", "happywan");
  const request = sealHappyWanRequest("happywan", {
    prompt: ["A long walk through the market"], resolution: ["720p"], aspectRatio: ["9:16"],
    firstFrame: [{ role: "image", artifact: image }],
  });
  assert.deepEqual(await r.prepare(c(request)).compile(resolve), {
    model: "happywan",
    input: { prompt: "A long walk through the market", media: [{ type: "first_frame", url: "data:image/png;base64,res_a" }] },
    parameters: { resolution: "720P", ratio: "9:16", duration: -1 },
  });

  for (const ports of [
    { referenceImage: [{ role: "image" as const, artifact: image }] },
    { prompt: ["x"], returnLastFrame: [true] },
    { prompt: ["x"], outputFormat: ["mov"] },
    { prompt: ["x"], watermark: [true] },
  ]) {
    assert.equal(supports(r, sealHappyWanRequest("happywan", ports)).status, "unsupported", JSON.stringify(Object.keys(ports)));
  }
});

test("Nano Banana 2 becomes an OpenAI Images request with aspect ratio and size", async () => {
  const r = route(false, "@hypit/nano-banana", "nano-banana-2");
  const request = sealNanoBananaRequest("nano-banana-2", {
    prompt: ["A poster that reads SALE"], aspectRatio: ["auto"], resolution: ["2K"], outputFormat: ["png"],
    images: [{ role: "image", artifact: image }],
  });
  assert.deepEqual(await r.prepare(c(request)).compile(resolve), {
    model: "gemini-3.1-flash-image", prompt: "A poster that reads SALE",
    image: ["data:image/png;base64,res_a"], image_size: "2K", response_format: "b64_json", n: 1,
  });
});
