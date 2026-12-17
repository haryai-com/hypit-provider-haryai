# hypit-provider-haryai

A [Hypit](https://github.com/hypit-ai/hypit) Provider for [HaryAI](https://haryai.com): Seedance 2.5 and 2.0 (with their Unlock models), HappyWan and Nano Banana 2, below their official prices, on one HaryAI balance.

Hypit's own model packages (`@hypit/seedance`, `@hypit/happywan`, `@hypit/nano-banana`) say what a video asks for. This Provider sends each request to the HaryAI model that is that model, under HaryAI's own model id, and stores the result in the Build.

## Models

<!-- models:start -->
| Hypit capability | Model | HaryAI model id | Price today |
|---|---|---|---|
| `@hypit/seedance@1#seedance-2` | Seedance 2.0 | `doubao-seedance-2-0-260128` | $0.133 / s at 720p (official $0.151) |
| `@hypit/seedance@1#seedance-2` | Seedance 2.0 Unlock ¹ | `dreamina-seedance-2-0-260128` | $0.142 / s at 720p (official $0.151) |
| `@hypit/seedance@1#seedance-2-fast` | Seedance 2.0 Fast | `doubao-seedance-2-0-fast-260128` | $0.06 / s at 720p (official $0.121) |
| `@hypit/seedance@1#seedance-2-fast` | Seedance 2.0 Fast Unlock ¹ | `dreamina-seedance-2-0-fast-260128` | $0.073 / s at 720p (official $0.121) |
| `@hypit/seedance@1#seedance-2-mini` | Seedance 2.0 mini | `doubao-seedance-2-0-mini-260615` | $0.025 / s at 720p (official $0.076) |
| `@hypit/seedance@1#seedance-2-mini` | Seedance 2.0 mini Unlock ¹ | `dreamina-seedance-2-0-mini-260615` | $0.038 / s at 720p (official $0.076) |
| `@hypit/seedance@1#seedance-2.5` | Seedance 2.5 | `doubao-seedance-2-5-260628` | $0.203 / s at 720p (official $0.231) |
| `@hypit/seedance@1#seedance-2.5` | Seedance 2.5 Unlock ¹ | `dreamina-seedance-2-5-260628` | $0.217 / s at 720p (official $0.231) |
| `@hypit/happywan@1#happywan` | HappyWan | `happywan` | $0.075 / s at 720p (official $0.1) |
| `@hypit/happywan@1#happywan` | HappyWan Unlock ¹ | `happywan-unlock` | $0.085 / s at 720p (official $0.1) |
| `@hypit/nano-banana@1#nano-banana-2` | Nano Banana 2 | `gemini-3.1-flash-image` | $0.0336 / image at 1K (official $0.0672) |
<!-- models:end -->

¹ Unlock: the same model with fewer content limits (for example real people's faces), at a smaller discount. Used when the Endpoint sets `"unlock": true`.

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
  "@hypit/happywan@1#happywan": "haryai.default"
}
```

Bind each capability you want served by HaryAI. Then store the key (from https://haryai.com/en/dashboard):

```bash
hypit auth login haryai.default --runtime hypit.runtime.json
```

To use the Unlock models, add a second Endpoint with `"unlock": true` (same key) and bind the Seedance capabilities to it.

With `@hypit/credential-store-env` selected in the Profile, the key can come from an environment variable instead: `"apiKey": { "store": "env", "key": "HARYAI_KEY" }`.

Optional config: `baseUrl` (default `https://api.haryai.com`), `defaultConcurrency`, `actionLimits`, `pollIntervalMs` (default 10 s), `requestTimeoutMs` (one HTTP call, default 5 min), `operationTimeoutMs` (one task, default 60 min).

## How requests go

- Seedance: ModelArk's task API, `POST /api/v3/contents/generations/tasks`, polled until `succeeded`, then `content.video_url` is downloaded.
- HappyWan: Alibaba Model Studio's API, `POST /api/v1/services/aigc/video-generation/video-synthesis`, polled at `/api/v1/tasks/{id}`. An omitted `duration` is sent as `-1` (the model picks the length), as the Hypit model defines it.
- Nano Banana 2: `POST /v1/images/generations` with `aspect_ratio` and `image_size`; the image comes back inline. The model picks the image format, so `output-format` is not sent; the stored file has the type it really is.
- References (images, video, audio) go inline as `data:` URLs; HaryAI stores them and gives the model a link. Nothing needs to be publicly reachable. Per file: images 30 MB (Nano Banana 20 MB), audio 15 MB, Seedance video 50 MB, HappyWan video 200 MB; a request up to 100 MB. Embedders can pass `publicAssetUrl` to send links instead.
- `person-reference` on Seedance references is accepted; HaryAI's request has no field for it.

Refused before anything is uploaded or charged, with the reason:

- A resolution, duration or reference count the HaryAI model doesn't offer (Seedance 2.0 at 4k, for example).
- Seedance `web-search="true"`.
- HappyWan without a prompt, a last frame without a first frame, `return-last-frame="true"`, `output-format="mov"` or `watermark="true"`.
- Nano Banana 2 at 1:4, 4:1, 1:8 or 8:1.

Errors keep HaryAI's code and message (`insufficient_user_quota` means the balance is too low). Result links are removed from messages.

## Docs

- Video API: https://haryai.com/docs/video.md
- Image API: https://haryai.com/docs/image.md
- Models and prices: https://haryai.com/models.json

## Development

`src/catalog.ts` and the model table above are generated from HaryAI's model files (`haryai-geo/build/hypit-haryai.mts`). `npm run check` typechecks against the published Hypit packages. The tests load Hypit's model packages, which run only inside a Hypit checkout: copy this folder to `examples/haryai/packages/provider-haryai` in github.com/hypit-ai/hypit, set its `@hypit/*` versions to `workspace:*`, then `pnpm install`, `pnpm check` and `node --import tsx --test examples/haryai/packages/provider-haryai/test/*.test.ts`.

## License

MIT. Hypit itself is under the Hypit Open Source License; this package contains none of its code and loads it as a peer dependency.
