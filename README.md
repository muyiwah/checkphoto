# PhotoCheck

Check and fix a passport or visa photo in the browser **before** you submit it. A rejected photo can mean a delayed application, a second trip and a second photo fee.

Built for Google's **#BuildHybridAI** hackathon (web / Chrome).

**Try it live: https://photocheck-hybrid.web.app** (tap “Try a sample photo”)

## What it does

1. **Pick a document** from 21 country and document specifications.
2. **Add a photo**, or try the sample (an AI-generated person).
3. **Measure and fix, on your device:** head size in millimetres, head tilt and turn, eyes open, even lighting and print resolution. Auto-fix crops to the document's size, replaces the background with an allowed colour and brightens under-exposed photos. It does not retouch the face, and it never aims the face at a target brightness, so skin tone is not used to decide corrections.
4. **Download** a print photo, an upload file within the form's size limits, and a 4×6 in print sheet.
5. **AI review** of what measuring can't judge: expression, mouth, eyes, glasses, head covering, hair, shadows, red-eye, background and natural look. Each item comes back with a reason and, where needed, a fix.

## How the hybrid AI works

| Layer | Runs | Used for |
|---|---|---|
| MediaPipe Face Landmarker and Selfie Segmenter | In the browser (WASM) | Exact geometry, lighting, background replacement |
| Firebase AI Logic, `ONLY_ON_DEVICE` (Chrome's Gemini Nano) | On the device | Tried first for the judgement checks |
| Firebase AI Logic, `ONLY_IN_CLOUD` (Gemini Developer API) | Google's cloud | Fallback, only with the user's consent |

- **Measurements are not left to the language model.** They are calculated in code, then given to the model as facts, so it only judges what geometry can't.
- **Routing is explicit** ([`src/ai/router.ts`](src/ai/router.ts)): the app builds two Firebase AI Logic models and chooses between them itself. A request carrying a photo cannot reach the cloud without consent, consent resets for every new photo, and the result says where it ran and why it fell back.
- **Structured output:** both routes get the same JSON schema; a tolerant parser drops malformed entries ([`src/ai/judgement.ts`](src/ai/judgement.ts)).
- **App Check** (reCAPTCHA Enterprise) protects the AI Logic endpoint.

The Firebase AI Logic calls are in [`src/ai/firebaseBackends.ts`](src/ai/firebaseBackends.ts).

**Test status:** the cloud route has been run end to end with a photo. The on-device route is implemented and its routing is unit-tested with fake models, but it has **not yet been run with a real Gemini Nano model**: our development machines lacked the disk space or hardware.

## Privacy

- Measuring and fixing happen in the browser. The face models and WASM runtime are served by the app itself.
- The photo is sent to Google only if the on-device model can't run **and** you tick the consent box. It is shrunk to at most 1024 px first.
- Cloud requests are handled under Google's Gemini API and Firebase terms. On the free tier, Google may keep submitted content and use it to improve its products. Project owners should also check their Firebase AI monitoring settings, which can record requests.
- PhotoCheck has no server or photo database of its own. It stores only two review counters in your browser. App Check loads Google's reCAPTCHA when the page opens.

## Run it

You need Node.js 20+, [bun](https://bun.sh) and your own Firebase project.

```bash
bun install
cp .env.example .env.local
bun run dev
```

Open http://localhost:5173. Measuring and fixing work without Firebase. For the AI review:

1. Create a Firebase project and a web app, and enable **AI Logic** with the Gemini Developer API.
2. Set up **App Check** with reCAPTCHA Enterprise for the web app.
3. Fill in `.env.local` (see the comments in [`.env.example`](.env.example)). For local development, register a debug token in App Check. Never commit it. Production builds leave it out.

Check and build:

```bash
bun run test
bun run build
```

Deploy to Firebase Hosting (change the project ID in `.firebaserc` to yours):

```bash
bunx firebase-tools login
bunx firebase-tools deploy --only hosting
```

### On-device model (optional)

Needs desktop Chrome with the Prompt API and its multimodal input flag enabled, capable hardware, and plenty of free disk space for the first download. When Chrome reports the model as downloadable, the app shows a download button. `chrome://on-device-internals` shows whether your computer qualifies.

## Limits

- Document rules **have not all been verified against official sources**. The app says so on each unchecked document and links to the source.
- Some authorities do not accept digitally edited photos, including replaced backgrounds.
- A passed check does not guarantee acceptance. AI can be wrong. PhotoCheck is not connected to any government.
- If a photo is cropped too tightly, auto-fix pads the edge and warns you. It does not invent missing shoulders.
- The interface is in English.

## Credits

- [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) and its Face Landmarker and Selfie Segmenter models, by Google.
- The sample portrait is AI-generated and does not show a real person.

## Licence

[Apache-2.0](LICENSE). See [NOTICE](NOTICE).
