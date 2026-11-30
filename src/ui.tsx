/** Presentation pieces: progress, score ring, checklist, photo viewer and measurement overlay. */
import { useEffect, useRef, useState } from 'react';
import type { CheckItem, CheckStatus } from './analysis/checklist';

const STATUS_ICON: Record<CheckStatus, string> = { pass: '✓', warn: '!', fail: '✕', pending: '?' };
const STATUS_WORD: Record<CheckStatus, string> = { pass: 'Passed', warn: 'Check', fail: 'Failed', pending: 'Not checked' };

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export const scrollToElement = (el: Element | null) =>
  el?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });

/** Brings a block into view when it first appears. */
export function useRevealScroll<T extends HTMLElement>(shown: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (shown) scrollToElement(ref.current);
  }, [shown]);
  return ref;
}

export function Progress({ steps }: { steps: { label: string; target: string; done: boolean; open: boolean }[] }) {
  const current = steps.findIndex((s) => !s.done);
  const done = steps.filter((s) => s.done).length;
  return (
    <nav className="progress" aria-label="Progress">
      <div className="track">
        <div className="fill" style={{ width: `${(done / steps.length) * 100}%` }} />
      </div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.label}>
            <button
              className={`${s.done ? 'done' : ''} ${i === current ? 'current' : ''}`}
              disabled={!s.open}
              aria-current={i === current ? 'step' : undefined}
              onClick={() => scrollToElement(document.getElementById(s.target))}
            >
              <span>{s.done ? '✓' : i + 1}</span>
              {s.label}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function ScoreRing({ passed, total, status }: { passed: number; total: number; status: CheckStatus }) {
  const length = 2 * Math.PI * 26;
  return (
    <svg className={`ring ${status}`} viewBox="0 0 64 64" role="img" aria-label={`${passed} of ${total} checks passed`}>
      <circle className="ring-track" cx="32" cy="32" r="26" />
      <circle
        className="ring-value"
        cx="32"
        cy="32"
        r="26"
        strokeDasharray={length}
        style={{ strokeDashoffset: length * (1 - (total ? passed / total : 0)), ['--length' as string]: length }}
      />
      <text x="32" y="37">
        {passed}/{total}
      </text>
    </svg>
  );
}

function summary(checks: CheckItem[]): { status: CheckStatus; text: string } {
  const count = (s: CheckStatus) => checks.filter((c) => c.status === s).length;
  const fail = count('fail');
  const look = count('warn') + count('pending');
  if (fail) return { status: 'fail', text: `${fail} to fix${look ? `, ${look} to look at` : ''}` };
  if (look) return { status: 'warn', text: `${look} to look at` };
  return { status: 'pass', text: 'All of these checks passed' };
}

/** A checklist with a score, a "problems only" filter and rows that open to show advice. */
export function CheckList({ checks }: { checks: CheckItem[] }) {
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const s = summary(checks);
  const passed = checks.filter((c) => c.status === 'pass').length;
  const hasProblems = passed < checks.length;
  const shown = problemsOnly && hasProblems ? checks.filter((c) => c.status !== 'pass') : checks;
  return (
    <>
      <div className="score">
        <ScoreRing passed={passed} total={checks.length} status={s.status} />
        <p className={`verdict ${s.status}`}>{s.text}</p>
        {hasProblems && passed > 0 && (
          <button className="chip" aria-pressed={problemsOnly} onClick={() => setProblemsOnly(!problemsOnly)}>
            {problemsOnly ? 'Show all' : 'Show problems only'}
          </button>
        )}
      </div>
      <ul className="checks">
        {shown.map((c, i) => {
          const advice = c.fix && c.status !== 'pass' ? c.fix : undefined;
          const hasMore = Boolean(c.detail || advice);
          // Problems start open; passed rows open on tap.
          const isOpen = hasMore && (open[c.id] ?? c.status !== 'pass');
          return (
            <li key={c.id} style={{ animationDelay: `${i * 70}ms` }}>
              <span className={`dot ${c.status}`} style={{ animationDelay: `${i * 70 + 150}ms` }} role="img" aria-label={STATUS_WORD[c.status]}>
                {STATUS_ICON[c.status]}
              </span>
              <div>
                {hasMore ? (
                  <button className="row-toggle" aria-expanded={isOpen} onClick={() => setOpen({ ...open, [c.id]: !isOpen })}>
                    <strong>{c.label}</strong>
                    <span className="chevron" aria-hidden="true">›</span>
                  </button>
                ) : (
                  <strong>{c.label}</strong>
                )}
                {isOpen && (
                  <div className="more">
                    {c.detail && <p>{c.detail}</p>}
                    {advice && <p className="fix">{advice}</p>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Where the head starts and ends in the finished photo, as fractions of its height. */
export interface HeadLines {
  top: number;
  bottom: number;
  label: string;
}

export function MeasuredPhoto({ src, alt, lines }: { src: string; alt: string; lines: HeadLines | null }) {
  const pct = (f: number) => `${Math.min(100, Math.max(0, f * 100))}%`;
  return (
    <div className="measured">
      <img src={src} alt={alt} />
      {lines && (
        <div className="overlay" aria-hidden="true">
          <i className="line" style={{ top: pct(lines.top) }} />
          <i className="line" style={{ top: pct(lines.bottom) }} />
          <i className="span" style={{ top: pct(lines.top), height: pct(lines.bottom - lines.top) }} />
          <b style={{ top: pct((lines.top + lines.bottom) / 2) }}>{lines.label}</b>
        </div>
      )}
    </div>
  );
}

/** A full-screen look at one photo. Escape, the button or a tap outside closes it. */
export function Lightbox({ photo, onClose }: { photo: { src: string; alt: string } | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (photo && !ref.current?.open) ref.current?.showModal();
    if (!photo && ref.current?.open) ref.current.close();
  }, [photo]);
  return (
    <dialog ref={ref} className="lightbox" onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      {photo && (
        <>
          <img src={photo.src} alt={photo.alt} />
          <button onClick={onClose}>Close</button>
        </>
      )}
    </dialog>
  );
}
