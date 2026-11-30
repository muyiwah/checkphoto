/**
 * PhotoCheck's one screen, in four steps: pick a document, add a photo, see the
 * on-device measurements and auto-fix, then (optionally) ask the AI to judge
 * what measuring can't: on-device first, cloud only with the user's OK.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createHybridRouter, downloadOnDeviceModel } from './ai/firebaseBackends';
import { judgementPrompt, judgementSchema, mergeJudgement, parseJudgement } from './ai/judgement';
import {
  CloudConsentRequired,
  recordRoute,
  type Availability,
  type HybridRouter,
  type RoutedResult,
  type RouteStats,
} from './ai/router';
import { buildChecklist, type CheckItem, type CheckStatus } from './analysis/checklist';
import { measurePhoto, type PhotoMeasurement } from './analysis/measurePhoto';
import { CLOUD_MODEL, getFirebase, isFirebaseConfigured } from './firebase';
import { toAiImage } from './process/aiImage';
import { exportAll, type Exports } from './process/exporters';
import { fixPhoto, NoFaceError, type FixedPhoto } from './process/fixPhoto';
import { BUNDLED_SPECS, flag, isVerified, sizeLabel } from './specs';
import { rangeLabel } from './specs/spec';

const STATS_KEY = 'photocheck.routeStats';
const SAMPLE_URL = `${import.meta.env.BASE_URL}samples/sample-portrait.jpg`;

function loadStats(): RouteStats {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY) ?? '') as RouteStats;
    if (typeof s.onDevice === 'number' && typeof s.cloud === 'number') return s;
  } catch {
    /* first run or storage blocked */
  }
  return { onDevice: 0, cloud: 0 };
}

const STATUS_ICON: Record<CheckStatus, string> = { pass: '✓', warn: '!', fail: '✕', pending: '?' };
const STATUS_WORD: Record<CheckStatus, string> = { pass: 'Passed', warn: 'Check', fail: 'Failed', pending: 'Not checked' };

/** The measured facts, as plain lines for the AI prompt (the AI judges; it must not re-measure). */
function factLines(checks: CheckItem[]): string[] {
  return checks.filter((c) => c.source === 'measured' && c.detail).map((c) => `${c.label}: ${c.detail}`);
}

function summary(checks: CheckItem[]): { status: CheckStatus; text: string } {
  const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
  const fail = count('fail');
  const look = count('warn') + count('pending');
  if (fail) return { status: 'fail', text: `${fail} to fix${look ? `, ${look} to look at` : ''}` };
  if (look) return { status: 'warn', text: `${look} to look at` };
  return { status: 'pass', text: 'All of these checks passed' };
}

function CheckList({ checks }: { checks: CheckItem[] }) {
  const s = summary(checks);
  return (
    <>
      <p className={`verdict ${s.status}`}>{s.text}</p>
      <ul className="checks">
        {checks.map((c) => (
          <li key={c.id}>
            <span className={`dot ${c.status}`} role="img" aria-label={STATUS_WORD[c.status]}>
              {STATUS_ICON[c.status]}
            </span>
            <div>
              <strong>{c.label}</strong>
              {c.detail && <p>{c.detail}</p>}
              {c.fix && c.status !== 'pass' && <p className="fix">{c.fix}</p>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

interface FixedView {
  photo: FixedPhoto;
  exports: Exports;
  checks: CheckItem[];
  urls: { print: string; upload: string; sheet: string };
}

interface Review {
  checks: CheckItem[];
  route: RoutedResult;
  subject: 'fixed' | 'original';
}

export default function App() {
  const [specId, setSpecId] = useState(BUNDLED_SPECS[0].id);
  const spec = BUNDLED_SPECS.find((s) => s.id === specId)!;
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [isSample, setIsSample] = useState(false);
  const [measure, setMeasure] = useState<PhotoMeasurement | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [bgHex, setBgHex] = useState(spec.backgrounds[0].hex);
  const [fixing, setFixing] = useState(false);
  const [fixed, setFixed] = useState<FixedView | null>(null);
  const [cloudAllowed, setCloudAllowed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [review, setReview] = useState<Review | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [onDevice, setOnDevice] = useState<Availability | 'checking'>('checking');
  const [nanoProgress, setNanoProgress] = useState<number | null>(null);
  const [stats, setStats] = useState<RouteStats>(loadStats);
  /** Bumped whenever the photo, document or background changes, so late results are dropped. */
  const version = useRef(0);

  function resetResults() {
    version.current++;
    setFixed(null);
    setFixing(false);
    setReview(null);
    setReviewing(false);
    setAiError(null);
    setPhotoError(null);
  }

  function choosePhoto(next: File | null, sample = false) {
    if (!next) return;
    if (!['image/jpeg', 'image/png'].includes(next.type)) {
      setPhotoError('Please choose a JPEG or PNG photo.');
      return;
    }
    resetResults();
    // Consent is per photo: a new picture never inherits the last one's OK.
    setCloudAllowed(false);
    setIsSample(sample);
    setFile(next);
  }

  function chooseSpec(id: string) {
    resetResults();
    setSpecId(id);
    setBgHex(BUNDLED_SPECS.find((s) => s.id === id)!.backgrounds[0].hex);
  }

  async function useSample() {
    try {
      const res = await fetch(SAMPLE_URL);
      if (!res.ok) throw new Error(String(res.status));
      choosePhoto(new File([await res.blob()], 'sample-portrait.jpg', { type: 'image/jpeg' }), true);
    } catch {
      setPhotoError('The sample photo could not be loaded.');
    }
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    choosePhoto(e.dataTransfer.files[0] ?? null);
  }

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!fixed) return;
    return () => Object.values(fixed.urls).forEach((u) => URL.revokeObjectURL(u));
  }, [fixed]);

  // Measure on this device whenever the photo or the document changes (nothing is sent anywhere).
  useEffect(() => {
    setMeasure(null);
    if (!file) return;
    let cancelled = false;
    setMeasuring(true);
    measurePhoto(file, spec)
      .then((m) => !cancelled && setMeasure(m))
      .catch(() => !cancelled && setPhotoError('This photo could not be measured. Try another one, or reload the page.'))
      .finally(() => !cancelled && setMeasuring(false));
    return () => {
      cancelled = true;
    };
  }, [file, spec]);

  async function fix() {
    if (!file) return;
    resetResults();
    const mine = version.current;
    setFixing(true);
    try {
      const photo = await fixPhoto(file, spec, bgHex);
      const exports = await exportAll(photo, spec);
      const checks = buildChecklist(spec, { ...photo.facts, exportPx: exports.upload.size, exportKb: exports.upload.kb });
      if (mine !== version.current) return;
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
      if (mine === version.current) {
        setPhotoError(e instanceof NoFaceError ? e.message : 'The photo could not be fixed. Try another one.');
      }
    } finally {
      if (mine === version.current) setFixing(false);
    }
  }

  const router: HybridRouter | null = useMemo(() => {
    if (!isFirebaseConfigured) return null;
    try {
      return createHybridRouter(getFirebase().ai, CLOUD_MODEL);
    } catch {
      return null;
    }
  }, []);

  // Always ask about image-capable Nano: photo checks need it.
  const refreshOnDevice = async () => {
    setOnDevice(
      router
        ? await router.onDeviceStatus({ prompt: '', image: { mimeType: 'image/jpeg', base64: '' } })
        : 'unavailable',
    );
  };
  useEffect(() => {
    void refreshOnDevice();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router]);

  async function downloadNano() {
    setAiError(null);
    setNanoProgress(0);
    try {
      await downloadOnDeviceModel(setNanoProgress);
    } catch {
      setAiError("Chrome couldn't download its on-device model. It needs desktop Chrome and plenty of free disk space.");
    } finally {
      setNanoProgress(null);
      await refreshOnDevice();
    }
  }

  async function runReview() {
    if (!router || !file) return;
    const mine = version.current;
    setReviewing(true);
    setAiError(null);
    setReview(null);
    try {
      const measured = fixed?.checks ?? measure?.checks ?? [];
      const image = await toAiImage(fixed ? fixed.exports.print.blob : file);
      const route = await router.run(
        { prompt: judgementPrompt(spec, factLines(measured)), image, responseSchema: judgementSchema() },
        { prefer: 'on-device', cloudAllowed },
      );
      if (mine !== version.current) return;
      const pending = measured.filter((c) => c.source !== 'measured');
      setReview({
        checks: mergeJudgement(pending, parseJudgement(route.text), route.where),
        route,
        subject: fixed ? 'fixed' : 'original',
      });
      const next = recordRoute(stats, route);
      setStats(next);
      try {
        localStorage.setItem(STATS_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked: counters stay per session */
      }
    } catch (e) {
      if (mine !== version.current) return;
      if (e instanceof CloudConsentRequired) {
        setAiError("On-device AI can't run here. To use the AI review, tick the box above to allow the cloud for this photo.");
      } else {
        console.error(e);
        setAiError('The AI review did not work this time. Your measurements and downloads are not affected. Please try again.');
      }
    } finally {
      if (mine === version.current) setReviewing(false);
    }
  }

  const hasFace = Boolean(measure && measure.checks.length > 0);
  const measuredOnly = (checks: CheckItem[]) => checks.filter((c) => c.source === 'measured');

  return (
    <main>
      <header>
        <h1>PhotoCheck</h1>
        <p className="lead">Get your passport or visa photo right before you submit it.</p>
        <p className="privacy">🔒 Measuring and fixing happen in your browser. Your photo only goes to the cloud if you allow it.</p>
      </header>

      <section className="card">
        <h2><span className="step">1</span> Choose your document</h2>
        <label htmlFor="spec" className="sr-only">Document</label>
        <select id="spec" value={specId} onChange={(e) => chooseSpec(e.target.value)}>
          {BUNDLED_SPECS.map((s) => (
            <option key={s.id} value={s.id}>
              {flag(s)} {s.countryName}: {s.document} ({sizeLabel(s)})
            </option>
          ))}
        </select>
        <div className="chips">
          <span>Size {sizeLabel(spec)}</span>
          <span>Head {rangeLabel(spec.headHeight)}</span>
          <span>Background: {spec.backgrounds.map((b) => b.name.toLowerCase()).join(' or ')}</span>
        </div>
        {!isVerified(spec) && (
          <p className="notice">
            These rules have not yet been checked against the official source. Confirm them on the{' '}
            <a href={spec.source} target="_blank" rel="noreferrer">official page</a> before you apply.
          </p>
        )}
      </section>

      <section className="card">
        <h2><span className="step">2</span> Add a photo</h2>
        <div className="drop" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
          {preview && <img src={preview} alt="Your photo" />}
          <div>
            <p className="muted">A front-on JPEG or PNG with space around your head works best.</p>
            <div className="row">
              <label className="button">
                {file ? 'Choose another photo' : 'Choose a photo'}
                <input
                  className="sr-only"
                  type="file"
                  accept="image/jpeg,image/png"
                  onChange={(e) => {
                    choosePhoto(e.target.files?.[0] ?? null);
                    e.target.value = '';
                  }}
                />
              </label>
              <button className="secondary" onClick={useSample}>Try a sample photo</button>
            </div>
            {isSample && <p className="muted">Sample: an AI-generated person, not a real one.</p>}
          </div>
        </div>
        {photoError && <p className="alert" role="alert">{photoError}</p>}
      </section>

      {file && (
        <section className="card" aria-live="polite">
          <h2><span className="step">3</span> Measure and fix <span className="badge">💻 On this device</span></h2>
          {measuring && <p className="muted">Measuring… the first photo takes a little longer while the face model loads.</p>}
          {measure && !hasFace && <p className="alert">No face found. Use a clear, front-on photo with your whole head in view.</p>}
          {measure && measure.faces > 1 && <p className="notice">{measure.faces} faces found. Only one person may be in the photo.</p>}
          {measure && hasFace && (
            <>
              {!fixed && (
                <>
                  <h3>Your photo as it is</h3>
                  <CheckList checks={measuredOnly(measure.checks)} />
                </>
              )}
              <div className="row">
                <label htmlFor="bg">Background</label>
                <select id="bg" className="auto" value={bgHex} onChange={(e) => { resetResults(); setBgHex(e.target.value); }}>
                  {spec.backgrounds.map((b) => (
                    <option key={b.hex} value={b.hex}>{b.name}</option>
                  ))}
                </select>
                <button disabled={fixing} onClick={fix}>{fixing ? 'Fixing…' : fixed ? 'Fix again' : 'Fix my photo'}</button>
              </div>
            </>
          )}

          {fixed && (
            <>
              <div className="compare">
                <figure>
                  <img src={preview ?? undefined} alt="Before" />
                  <figcaption>Before</figcaption>
                </figure>
                <figure>
                  <img src={fixed.urls.print} alt="After fixing" />
                  <figcaption>After</figcaption>
                </figure>
              </div>
              <CheckList checks={measuredOnly(fixed.checks)} />
              <p className="muted">
                {fixed.photo.usedHairTop ? 'Head size measured to the top of the hair. ' : 'Top of head estimated. '}
                {fixed.photo.backgroundReplaced ? 'Background replaced. ' : 'Background could not be replaced. '}
                {fixed.photo.gain !== 1 ? 'The photo was under-exposed, so it was brightened.' : 'Brightness left as it was.'}
              </p>
              <p className="muted">Some authorities do not accept digitally edited photos, including replaced backgrounds. Check the official rules.</p>
              <div className="row">
                <a className="button" href={fixed.urls.print} download="photocheck-print.jpg">Print photo</a>
                <a className="button" href={fixed.urls.upload} download="photocheck-upload.jpg">
                  Upload file ({Math.round(fixed.exports.upload.kb)} KB)
                </a>
                <a className="button" href={fixed.urls.sheet} download="photocheck-4x6-sheet.jpg">
                  4×6 sheet ({fixed.exports.sheet.photos} photos)
                </a>
              </div>
            </>
          )}
        </section>
      )}

      {file && hasFace && (
        <section className="card" aria-live="polite">
          <h2><span className="step">4</span> AI review</h2>
          <p>
            Measuring can't judge expression, glasses, head coverings or shadows. The AI reviews your{' '}
            {fixed ? 'fixed' : 'original'} photo: on this device if Chrome's built-in model is ready, otherwise in the cloud
            if you allow it.
          </p>
          <label className="consent">
            <input type="checkbox" checked={cloudAllowed} onChange={(e) => setCloudAllowed(e.target.checked)} />
            <span>
              If on-device AI can't run, send this photo to Google's Gemini through Firebase AI Logic. Google's terms apply,
              and on the free tier Google may keep it and use it to improve its products.
            </span>
          </label>
          <div className="row">
            <button disabled={!router || reviewing || fixing} onClick={runReview}>
              {reviewing ? 'Reviewing…' : 'Review with AI'}
            </button>
            <span className="badge">On-device model: {onDevice}</span>
          </div>
          {(onDevice === 'downloadable' || onDevice === 'downloading' || nanoProgress !== null) && (
            <div className="row">
              <button className="secondary" disabled={nanoProgress !== null} onClick={downloadNano}>
                {nanoProgress !== null ? `Downloading… ${Math.round(nanoProgress * 100)}%` : 'Download the on-device model (2–4 GB, once)'}
              </button>
            </div>
          )}
          {!router && <p className="notice">AI review is not set up in this copy of PhotoCheck.</p>}
          {aiError && <p className="alert" role="alert">{aiError}</p>}
          {review && (
            <>
              <p className="route">
                <span className="badge">
                  {review.route.where === 'on-device' ? '💻 Reviewed on this device (Gemini Nano)' : '☁️ Reviewed in the cloud (Gemini)'}
                </span>
                {review.route.fallbackReason && <span className="muted"> Why: {review.route.fallbackReason}.</span>}
              </p>
              <CheckList checks={review.checks} />
              <p className="muted">This reviewed your {review.subject} photo. AI can be wrong.</p>
            </>
          )}
        </section>
      )}

      <footer>
        <p>AI reviews in this browser: {stats.onDevice} on this device · {stats.cloud} in the cloud.</p>
        <p>PhotoCheck is not connected to any government. A passed check does not guarantee that a photo will be accepted.</p>
      </footer>
    </main>
  );
}
