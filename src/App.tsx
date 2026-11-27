/**
 * Day-1 shell: proves the Firebase AI Logic hybrid call end to end
 * (on-device first, cloud fallback with consent) before the real UI lands.
 */
import { useEffect, useMemo, useState } from 'react';
import { createHybridRouter, downloadOnDeviceModel } from './ai/firebaseBackends';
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
import { buildChecklist, overall, type CheckItem, type CheckStatus } from './analysis/checklist';
import { measurePhoto, type PhotoMeasurement } from './analysis/measurePhoto';
import { exportAll, type Exports } from './process/exporters';
import { fixPhoto, NoFaceError, type FixedPhoto } from './process/fixPhoto';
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

const STATUS_ICON: Record<CheckStatus, string> = { pass: '✅', warn: '⚠️', fail: '❌', pending: '…' };

/** The measured facts, as plain lines for the AI prompt (the AI judges; it must not re-measure). */
function factLines(checks: CheckItem[]): string[] {
  return checks.filter((c) => c.source === 'measured' && c.detail).map((c) => `${c.label}: ${c.detail}`);
}

function CheckList({ checks }: { checks: CheckItem[] }) {
  return (
    <ul className="checks">
      {checks
        .filter((c) => c.source === 'measured')
        .map((c) => (
          <li key={c.id}>
            {STATUS_ICON[c.status]} {c.label}
            {c.detail && <span className="muted"> — {c.detail}</span>}
            {c.fix && c.status !== 'pass' && <span className="muted"> {c.fix}</span>}
          </li>
        ))}
    </ul>
  );
}

interface FixedView {
  photo: FixedPhoto;
  exports: Exports;
  checks: CheckItem[];
  urls: { print: string; upload: string; sheet: string };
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
  const [measure, setMeasure] = useState<PhotoMeasurement | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [bgHex, setBgHex] = useState(spec.backgrounds[0].hex);
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState<FixedView | null>(null);

  useEffect(() => setBgHex(spec.backgrounds[0].hex), [spec]);
  // A new photo, document or background colour makes the old result stale; free its download URLs.
  useEffect(() => {
    setFixed(null);
  }, [file, spec, bgHex]);
  useEffect(() => {
    if (!fixed) return;
    return () => Object.values(fixed.urls).forEach((u) => URL.revokeObjectURL(u));
  }, [fixed]);

  async function fix() {
    if (!file) return;
    setFixing(true);
    setError(null);
    try {
      const photo = await fixPhoto(file, spec, bgHex);
      const exports = await exportAll(photo, spec);
      const checks = buildChecklist(spec, { ...photo.facts, exportPx: exports.upload.size, exportKb: exports.upload.kb });
      setFixed({
        photo,
        exports,
        checks,
        urls: {
          print: URL.createObjectURL(exports.print.blob),
          upload: URL.createObjectURL(exports.upload.blob),
          sheet: URL.createObjectURL(exports.sheet.blob),
        },
      });
    } catch (e) {
      setError(e instanceof NoFaceError ? e.message : `Could not fix the photo: ${e}`);
    } finally {
      setFixing(false);
    }
  }

  // Measure on this device whenever the photo or the document changes (no network involved).
  useEffect(() => {
    setMeasure(null);
    if (!file) return;
    let cancelled = false;
    setMeasuring(true);
    measurePhoto(file, spec)
      .then((m) => !cancelled && setMeasure(m))
      .catch((e) => !cancelled && setError(`Could not measure the photo: ${e}`))
      .finally(() => !cancelled && setMeasuring(false));
    return () => {
      cancelled = true;
    };
  }, [file, spec]);

  const router: HybridRouter | null = useMemo(() => {
    if (!isFirebaseConfigured) return null;
    try {
      return createHybridRouter(getFirebase().ai, CLOUD_MODEL);
    } catch (e) {
      setError(String(e));
      return null;
    }
  }, []);

  // Always ask about image-capable Nano: photo checks need it, and one download covers text too.
  const refreshOnDevice = () =>
    router
      ? router.onDeviceStatus({ prompt: '', image: { mimeType: 'image/jpeg', base64: '' } }).then(setOnDevice)
      : setOnDevice('unavailable');
  useEffect(() => {
    void refreshOnDevice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  const [nanoProgress, setNanoProgress] = useState<number | null>(null);
  async function downloadNano() {
    setError(null);
    setNanoProgress(0);
    try {
      await downloadOnDeviceModel(setNanoProgress);
    } catch (e) {
      setError(`Could not download the on-device model: ${e}`);
    } finally {
      setNanoProgress(null);
      await refreshOnDevice();
    }
  }

  async function run() {
    if (!router) return;
    setBusy(true);
    setError(null);
    setResult(null);
    setJudgement(null);
    try {
      const image = file ? await readImage(file) : undefined;
      const prompt = image
        ? judgementPrompt(spec, measure?.checks.length ? factLines(measure.checks) : ['(no measurements: judge only what you can see)'])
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
        {(onDevice === 'downloadable' || onDevice === 'downloading' || nanoProgress !== null) && (
          <div className="row">
            <button disabled={nanoProgress !== null} onClick={downloadNano}>
              {nanoProgress !== null
                ? `Downloading Gemini Nano… ${Math.round(nanoProgress * 100)}%`
                : onDevice === 'downloading'
                  ? 'Resume Gemini Nano download'
                  : 'Download on-device model (2–4 GB, once)'}
            </button>
            <span className="muted">Keep this tab open until it finishes.</span>
          </div>
        )}
        <p className="muted">
          Checked privately on this device: {stats.onDevice} · cloud calls: {stats.cloud}
        </p>
      </div>

      {error && <div className="card err">{error}</div>}

      {file && (
        <div className="card">
          <span className="badge">💻 Measured on this device</span>
          {measuring && <p className="muted">Measuring…</p>}
          {measure && measure.checks.length === 0 && (
            <p>No face found. Use a clear, front-on photo with your whole head in view.</p>
          )}
          {measure && measure.faces > 1 && <p className="muted">⚠️ {measure.faces} faces found; only one person may be in the photo.</p>}
          {measure && measure.checks.length > 0 && (
            <>
              <p>
                <strong>
                  {STATUS_ICON[overall(measure.checks)]} {measure.width}×{measure.height} px
                </strong>
              </p>
              <CheckList checks={measure.checks} />
              <p className="muted">Expression, glasses and headwear are judged by the AI when you tap "Check photo".</p>
              <div className="row">
                <label htmlFor="bg" style={{ fontWeight: 400 }}>
                  Background
                </label>
                <select id="bg" value={bgHex} onChange={(e) => setBgHex(e.target.value)} style={{ width: 'auto' }}>
                  {spec.backgrounds.map((b) => (
                    <option key={b.hex} value={b.hex}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <button disabled={fixing} onClick={fix}>
                  {fixing ? 'Fixing…' : 'Fix my photo'}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {fixed && (
        <div className="card">
          <span className="badge">💻 Fixed on this device</span>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <img src={fixed.urls.print} alt="Fixed photo" style={{ width: 200, border: '1px solid #ddd' }} />
            <div>
              <p>
                <strong>
                  {STATUS_ICON[overall(fixed.checks)]} {spec.countryName} {spec.document}
                </strong>
              </p>
              <CheckList checks={fixed.checks} />
              <p className="muted">
                {fixed.photo.usedHairTop ? 'Head size measured to the top of the hair. ' : 'Top of head estimated (segmentation unavailable). '}
                {fixed.photo.backgroundReplaced ? 'Background replaced. ' : 'Background could not be replaced. '}
                {fixed.photo.gain !== 1 ? `Brightness adjusted (×${fixed.photo.gain.toFixed(2)}).` : 'Brightness left as it was.'}
              </p>
            </div>
          </div>
          <div className="row">
            <a href={fixed.urls.print} download="photocheck-print.jpg">
              ⬇ Print photo ({fixed.exports.print.size.width}×{fixed.exports.print.size.height})
            </a>
            <a href={fixed.urls.upload} download="photocheck-upload.jpg">
              ⬇ Upload file ({fixed.exports.upload.size.width}×{fixed.exports.upload.size.height}, {Math.round(fixed.exports.upload.kb)} KB)
            </a>
            <a href={fixed.urls.sheet} download="photocheck-4x6-sheet.jpg">
              ⬇ 4×6 sheet ({fixed.exports.sheet.photos} photos)
            </a>
          </div>
        </div>
      )}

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
