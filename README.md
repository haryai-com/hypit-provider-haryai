# hypit-provider-haryai

A [Hypit](https://github.com/hypit-ai/hypit) Provider for [HaryAI](https://haryai.com): every video, image and audio model HaryAI sells, below their official prices, on one HaryAI balance. Install it and Hypit has them all.

Where Hypit has a model package for the model (`@hypit/seedance`, `@hypit/happywan`, `@hypit/nano-banana`), this Provider serves that package's capability. Every other model comes with this package as its own Model module, one exact capability per model: Seedance 2.5 Flash, Kling, Wan, the newer Nano Banana, GPT-Image, Seedream and Seed Audio, and whatever HaryAI adds next. Each request goes to the HaryAI model that is that model, under HaryAI's own model id, and the result is stored in the Build.

## Models

<!-- models:start -->
| Model | HaryAI model id | In Hypit | Price today |
|---|---|---|---|
| Seedance 2.0 | `doubao-seedance-2-0-260128` | `@hypit/seedance@1#seedance-2`, `<seedance:TextVideo model="standard">` | $0.133 / s at 720p (official $0.151) |
| Seedance 2.0 Unlock ¹ | `dreamina-seedance-2-0-260128` | `@hypit/seedance@1#seedance-2`, `<seedance:TextVideo model="standard">` | $0.142 / s at 720p (official $0.151) |
| Seedance 2.0 Fast | `doubao-seedance-2-0-fast-260128` | `@hypit/seedance@1#seedance-2-fast`, `<seedance:TextVideo model="fast">` | $0.06 / s at 720p (official $0.121) |
| Seedance 2.0 Fast Unlock ¹ | `dreamina-seedance-2-0-fast-260128` | `@hypit/seedance@1#seedance-2-fast`, `<seedance:TextVideo model="fast">` | $0.073 / s at 720p (official $0.121) |
| Seedance 2.0 mini | `doubao-seedance-2-0-mini-260615` | `@hypit/seedance@1#seedance-2-mini`, `<seedance:TextVideo model="mini">` | $0.025 / s at 720p (official $0.076) |
| Seedance 2.0 mini Unlock ¹ | `dreamina-seedance-2-0-mini-260615` | `@hypit/seedance@1#seedance-2-mini`, `<seedance:TextVideo model="mini">` | $0.038 / s at 720p (official $0.076) |
| Seedance 2.5 | `doubao-seedance-2-5-260628` | `@hypit/seedance@1#seedance-2.5`, `<seedance:TextVideo model="2.5">` | $0.203 / s at 720p (official $0.231) |
| Seedance 2.5 Unlock ¹ | `dreamina-seedance-2-5-260628` | `@hypit/seedance@1#seedance-2.5`, `<seedance:TextVideo model="2.5">` | $0.217 / s at 720p (official $0.231) |
| HappyWan | `happywan` | `@hypit/happywan@1#happywan`, `<hw:TextVideo model="happywan">` | $0.075 / s at 720p (official $0.1) |
| HappyWan Unlock ¹ | `happywan-unlock` | `@hypit/happywan@1#happywan`, `<hw:TextVideo model="happywan">` | $0.085 / s at 720p (official $0.1) |
| Seedance 2.6 | `doubao-seedance-2-6-261215` | `<haryai:TextVideo model="seedance-2-6">` | $0.202 / s at 720p (official $0.253) |
| Seedance 2.6 Unlock ¹ | `dreamina-seedance-2-6-261215` | `<haryai:TextVideo model="seedance-2-6">` | $0.238 / s at 720p (official $0.253) |
| Seedance 2.6 Flash | `doubao-seedance-2-6-flash-261215` | `<haryai:TextVideo model="seedance-2-6-flash">` | $0.081 / s at 720p (official $0.102) |
| Seedance 2.6 Flash Unlock | `dreamina-seedance-2-6-flash-261215` | `<haryai:TextVideo model="seedance-2-6-flash-unlock">` | $0.095 / s at 720p (official $0.102) |
| Seedance 2.5 Flash | `doubao-seedance-2-5-flash-261115` | `<haryai:TextVideo model="seedance-2-5-flash">` | $0.133 / s at 720p (official $0.151) |
| Seedance 2.5 Flash Unlock ¹ | `dreamina-seedance-2-5-flash-261115` | `<haryai:TextVideo model="seedance-2-5-flash">` | $0.142 / s at 720p (official $0.151) |
| Wan 3.0 | `wan3.0-video` | `<haryai:TextVideo model="wan-3-0">` | $0.06 / s at 720p (official $0.1) |
| Kling 4.5 Preview | `kling-4.5-preview-cn` | `<haryai:TextVideo model="kling-4-5-preview">` | $0.053 / s at 480p (official $0.066) |
| Kling 4.5 Preview Unlock | `kling-4.5-preview` | `<haryai:TextVideo model="kling-4-5-preview-unlock">` | $0.058 / s at 480p (official $0.066) |
| Nano Banana 2 | `gemini-3.1-flash-image` | `@hypit/nano-banana@1#nano-banana-2`, `<nano:Image>` | $0.0336 / image at 1K (official $0.0672) |
| Seedream 5.5 | `dola-seedream-5-5-261028` | `<haryai:Image model="seedream-5-5">` | $0.016 / image at 1K (official $0.02) |
| Nano Banana 3 | `gemini-nano-banana-3` | `<haryai:Image model="nano-banana-3">` | $0.0319 / image at 1K (official $0.0336) |
| Nano Banana 2.1 | `gemini-nano-banana-2.1` | `<haryai:Image model="nano-banana-2-1">` | $0.0168 / image at 1K (official $0.0336) |
| GPT-Image 2.6 Sunburst | `gpt-image-2.6-sunburst` | `<haryai:Image model="gpt-image-2-6-sunburst">` | $0.0369 / image at 1K (official $0.0527) |
| GPT-Image 2.6 Flare | `gpt-image-2.6-flare` | `<haryai:Image model="gpt-image-2-6-flare">` | $0.0369 / image at 1K (official $0.0527) |
| Seed Audio 1.5 | `doubao-seed-audio-1-5-261128` | `<haryai:Audio model="seed-audio-1-5">`, `<haryai:SeparateAudio>`, `<haryai:DubVideo>` | $0.00231 / s of audio from text (official $0.00251) |
| Seed Audio 1.5 Unlock ¹ | `dola-seed-audio-1-5-261128` | `<haryai:Audio model="seed-audio-1-5">`, `<haryai:SeparateAudio>`, `<haryai:DubVideo>` | $0.0023 / s of audio from text (official $0.0025) |
<!-- models:end -->

¹ Unlock: the same model with fewer content limits (for example real people's faces), at a smaller discount. Used when the Endpoint sets `"unlock": true`. Kling's two editions are two models instead: write `model="kling-4-5-preview"` or `model="kling-4-5-preview-unlock"` per video.

Prices come from HaryAI at run time: `hypit pricing <run>` shows the rates your key pays (`GET /v1/models` with the key; the public `haryai.com/models.json` before a key is stored). A failed or refused task is not charged.

## Install

In the video project:

```bash
npm install hypit-provider-haryai
```

Add the Endpoint to the project's Runtime Profile (`hypit.runtime.json`); `hypit.runtime.example.json` in this package has the whole file:

```json
"endpoints": {
  "haryai.default": {
    "use": "hypit-provider-haryai",
    "pool": "haryai.default",
    "config": { "apiKey": { "store": "local", "key": "haryai.api-key" } }
  }
},
"bindings": {
  "@hypit/seedance@1#seedance-2.5": "haryai.default",
  "@hypit/happywan@1#happywan": "haryai.default",
  "hypit-provider-haryai@1#kling-4-5-preview": "haryai.default",
  "hypit-provider-haryai@1#nano-banana-3": "haryai.default"
}
```

Bind each capability you want served by HaryAI. This package's own models have no other Provider, so with one HaryAI Endpoint they need no binding. Then store the key (from https://haryai.com/en/dashboard):

```bash
hypit auth login haryai.default --runtime hypit.runtime.json
```

To use the Unlock models, add a second Endpoint with `"unlock": true` (same key) and bind the capabilities that have one (Seedance, HappyWan, Seed Audio) to it.

With `@hypit/credential-store-env` selected in the Profile, the key can come from an environment variable instead: `"apiKey": { "store": "env", "key": "HARYAI_KEY" }`.

Optional config: `baseUrl` (default `https://api.haryai.com`), `defaultConcurrency`, `actionLimits`, `pollIntervalMs` (default 10 s), `requestTimeoutMs` (one HTTP call, default 5 min), `operationTimeoutMs` (one task, default 60 min).

## Use the models in a video

Import this package's module next to the others; its models are picked by `model`, the slug in the table above (HaryAI's model id works too):

```svml
<import as="haryai" from="hypit-provider-haryai@1"/>

<haryai:TextVideo id="opening" model="seedance-2-5-flash" prompt={direction} duration="5" resolution="720p" aspect-ratio="9:16"/>
<haryai:FrameVideo id="kite" model="kling-4-5-preview" prompt={direction} first-frame={start.image} resolution="1080p"/>
<haryai:ReferenceVideo id="take" model="seedance-2-5-flash" prompt={direction} duration="8">
  <haryai:Reference image={presenter}/>
  <haryai:Reference audio={voice}/>
</haryai:ReferenceVideo>
<haryai:Image id="poster" model="nano-banana-3" prompt={brief} aspect-ratio="9:16" resolution="2K">
  <haryai:Reference image={product}/>
</haryai:Image>
<haryai:Audio id="dialogue" model="seed-audio-1-5" prompt={script} output-format="mp3">
  <haryai:Reference audio={host-voice}/>
</haryai:Audio>
<haryai:SeparateAudio id="voices" model="seed-audio-1-5" prompt={which-tracks} audio={scene.audio}/>
<haryai:DubVideo id="dub-ja" model="seed-audio-1-5" video={talk.video} language="ja"/>
```

The outputs are `<id>.video`, `<id>.image` and `<id>.audio`. `hypit vocabulary hypit-provider-haryai` lists each model's resolutions, lengths and reference limits; a value a model doesn't take is refused when the Source compiles, before anything is sent.

- Video: `duration` in whole seconds within the model's range. Kling and Wan pick the length when it is left out. Kling always adds sound; with a first frame the video takes the frame's proportions. Kling takes frames only, no references.
- Image: `aspect-ratio`, `resolution`, and for GPT-Image `quality` (`low`, `medium`, `high`).
- Audio: one task per element. `Audio` writes speech, effects and music from the prompt, optionally with up to six voice clips, or one image, or one video. `SeparateAudio` splits a clip into the tracks the prompt names; `<id>.audio` is the first, and every track is kept in the Build Result. `DubVideo` dubs a video's Chinese or English speech into another language as one audio track.

## How requests go

- Seedance: ModelArk's task API, `POST /api/v3/contents/generations/tasks`, polled until `succeeded`, then `content.video_url` is downloaded.
- HappyWan: Alibaba Model Studio's API, `POST /api/v1/services/aigc/video-generation/video-synthesis`, polled at `/api/v1/tasks/{id}`. An omitted `duration` is sent as `-1` (the model picks the length), as the Hypit model defines it.
- Wan 3.0: the same Model Studio API as HappyWan; an omitted `duration` is sent as `-1` too.
- Kling and Seedance 2.5 Flash: the same ModelArk task API as Seedance.
- Nano Banana: `POST /v1/images/generations` with `aspect_ratio` and `image_size`; the image comes back inline. The model picks the image format, so `output-format` is not sent; the stored file has the type it really is.
- Seedream 5.5: `POST /v1/images/generations` with `size` in pixels for the ratio (the size name alone without one) and references in `image`.
- GPT-Image 2.6: OpenAI's Images API, `size` in pixels for the ratio and `quality`; with references, `POST /v1/images/edits` as multipart `image[]` files.
- Seed Audio: Ark's synchronous `POST /api/v3/contents/generations`; the answer is the finished audio (a link per track), downloaded and stored. A dubbing takes about as long as the video, so these calls wait up to 15 minutes.
- References (images, video, audio) go inline as `data:` URLs; HaryAI stores them and gives the model a link. Nothing needs to be publicly reachable. Per file: images 30 MB (Nano Banana 20 MB), audio 15 MB, Seedance video 50 MB, HappyWan and Wan video 200 MB; a request up to 100 MB. Embedders can pass `publicAssetUrl` to send links instead.
- `person-reference` on Seedance references is accepted; HaryAI's request has no field for it.

Refused before anything is uploaded or charged, with the reason:

- A resolution, duration or reference count the HaryAI model doesn't offer (Seedance 2.0 at 4k, for example).
- Seedance `web-search="true"`.
- HappyWan without a prompt, a last frame without a first frame, `return-last-frame="true"`, `output-format="mov"` or `watermark="true"`.
- Nano Banana 2 at 1:4, 4:1, 1:8 or 8:1.
- For this package's own models, anything outside the model's table already fails when the Source compiles (Kling at 720p, a reference on Kling, a dubbing with a prompt).

Errors keep HaryAI's code and message (`insufficient_user_quota` means the balance is too low). Result links are removed from messages.

## Docs

- Setup guide (an agent prompt, or by hand): https://haryai.com/en/docs/hypit
- Video API: https://haryai.com/docs/video.md
- Image API: https://haryai.com/docs/image.md
- Models and prices: https://haryai.com/models.json

## Development

`src/catalog.ts` and the model table above are generated from HaryAI's model files (`haryai-geo/build/hypit-haryai.mts`); the builder fails if HaryAI's `/models.json` sells a video, image or audio model this package lacks. `npm run check` typechecks against the published Hypit packages. The tests load Hypit's model packages, which run only inside a Hypit checkout: copy this folder to `examples/haryai/packages/provider-haryai` in github.com/hypit-ai/hypit, set its `@hypit/*` versions to `workspace:*`, then `pnpm install`, `pnpm check` and `node --import tsx --test examples/haryai/packages/provider-haryai/test/*.test.ts`. The `test` workflow does that on every push, then runs `e2e/run.sh` in a fresh `npm install -g @hypit/hypit`: one Build per model with a HaryAI key that has no balance, so each request is accepted and refused for the balance (402) before any model runs, and nothing is charged.

## License

MIT. Hypit itself is under the Hypit Open Source License; this package contains none of its code and loads it as a peer dependency.
