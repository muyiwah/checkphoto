/**
 * Day-1 shell: proves the Firebase AI Logic hybrid call end to end
 * (on-device first, cloud fallback with consent) before the real UI lands.
 */
import { useEffect, useMemo, useState } from 'react';
import { createHybridRouter } from './ai/firebaseBackends';
import { judgementPrompt, judgementSchema, parseJudgement, type Judgement } from './ai/judgement';
import {
  CloudConsentRequired,
  recordRoute,
  type Availability,
  type HybridRouter,
  type ImagePart,
  type RoutedResult,
  type RouteStats,
} from './ai/router';
import { CLOUD_MODEL, getFirebase, isFirebaseConfigured } from './firebase';
import { BUNDLED_SPECS, flag, isVerified, sizeLabel } from './specs';

const STATS_KEY = 'photocheck.routeStats';

function loadStats(): RouteStats {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY) ?? '') as RouteStats;
    if (typeof s.onDevice === 'number' && typeof s.cloud === 'number') return s;
  } catch {
    /* first run or storage blocked */
  }
  return { onDevice: 0, cloud: 0 };
}

async function readImage(file: File): Promise<ImagePart> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return { mimeType, base64: url.slice(url.indexOf(',') + 1) };
}

export default function App() {
  const [specId, setSpecId] = useState(BUNDLED_SPECS[0].id);
  const spec = BUNDLED_SPECS.find((s) => s.id === specId)!;
  const [file, setFile] = useState<File | null>(null);
  const [cloudAllowed, setCloudAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RoutedResult | null>(null);
  const [judgement, setJudgement] = useState<Judgement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onDevice, setOnDevice] = useState<Availability | 'checking'>('checking');
  const [stats, setStats] = useState<RouteStats>(loadStats);

  const router: HybridRouter | null = useMemo(() => {
    if (!isFirebaseConfigured) return null;
    try {
      return createHybridRouter(getFirebase().ai, CLOUD_MODEL);
    } catch (e) {
      setError(String(e));
      return null;
    }
  }, []);

  useEffect(() => {
    if (!router) return setOnDevice('unavailable');
    router.onDeviceStatus({ prompt: '', image: file ? { mimeType: 'image/jpeg', base64: '' } : undefined }).then(setOnDevice);
  }, [router, file]);

  async function run() {
    if (!router) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setJudgement(null);
    try {
      const image = file ? await readImage(file) : undefined;
      const prompt = image
        ? judgementPrompt(spec, ['(measurements not wired yet: judge only what you can see)'])
        : `In one sentence, what makes a good ${spec.countryName} ${spec.document} photo?`;
      const r = await router.run(
        { prompt, image, responseSchema: image ? judgementSchema() : undefined },
        { prefer: 'on-device', cloudAllowed },
      );
      setResult(r);
      if (image) setJudgement(parseJudgement(r.text));
      const next = recordRoute(stats, r);
      setStats(next);
      try {
        localStorage.setItem(STATS_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked: counters stay per session */
      }
    } catch (e) {
      setError(e instanceof CloudConsentRequired ? `${e.reason}. Tick "Allow cloud" to send it to Gemini in the cloud.` : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>PhotoCheck</h1>
      <p className="lead">Check and fix passport and visa photos privately, on your device.</p>

      {!isFirebaseConfigured && (
        <div className="card err">Firebase isn't configured yet: copy <code>.env.example</code> to <code>.env.local</code> and fill it in (see docs/firebase-setup.md).</div>
      )}

      <div className="card">
        <label htmlFor="spec">Document</label>
        <select id="spec" value={specId} onChange={(e) => setSpecId(e.target.value)}>
          {BUNDLED_SPECS.map((s) => (
            <option key={s.id} value={s.id}>
              {flag(s)} {s.countryName}: {s.document} ({sizeLabel(s)})
            </option>
          ))}
        </select>
        {!isVerified(spec) && <p className="muted">⚠️ Not yet checked against the official source: <a href={spec.source}>{spec.source}</a></p>}

        <div className="row">
          <input type="file" accept="image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
        <div className="row">
          <label style={{ fontWeight: 400 }}>
            <input type="checkbox" checked={cloudAllowed} onChange={(e) => setCloudAllowed(e.target.checked)} /> Allow cloud (☁️) if on-device
            isn't available
          </label>
        </div>
        <div className="row">
          <button disabled={!router || busy} onClick={run}>
            {busy ? 'Checking…' : file ? 'Check photo' : 'Test AI (text only)'}
          </button>
          <span className="badge">💻 on-device: {onDevice}</span>
          <span className="badge">☁️ cloud model: {CLOUD_MODEL}</span>
        </div>
        <p className="muted">
          Checked privately on this device: {stats.onDevice} · cloud calls: {stats.cloud}
        </p>
      </div>

      {error && <div className="card err">{error}</div>}

      {result && (
        <div className="card">
          <span className="badge">{result.where === 'on-device' ? '💻 On this device (Gemini Nano)' : '☁️ Cloud (Gemini)'}</span>
          {result.fallbackReason && <p className="muted">Fell back to the cloud: {result.fallbackReason}</p>}
          {judgement ? <pre>{JSON.stringify(judgement, null, 2)}</pre> : <p>{result.text}</p>}
        </div>
      )}
    </main>
  );
}
