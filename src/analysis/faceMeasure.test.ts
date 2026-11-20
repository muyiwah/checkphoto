import { describe, expect, it } from 'vitest';
import { BUNDLED_SPECS } from '../specs';
import { factsFromMeasurement, LM, measureFace, yawFromMatrix, type FaceResult, type Landmark } from './faceMeasure';

const W = 1000;
const H = 1400;

/** A 478-point face with only the landmarks we use set (pixels in, normalised out). */
function face(opts: {
  eyeY?: number;
  chinY?: number;
  topY?: number;
  rollDeg?: number;
  blink?: [number, number];
  matrix?: number[];
  iris?: boolean;
}): FaceResult {
  const { eyeY = 500, chinY = 900, topY = 250, rollDeg = 0, iris = true } = opts;
  const landmarks: Landmark[] = Array.from({ length: iris ? 478 : 468 }, () => ({ x: 0.5, y: 0.5 }));
  const set = (i: number, x: number, y: number) => (landmarks[i] = { x: x / W, y: y / H });
  const half = 100;
  const dy = Math.tan((rollDeg * Math.PI) / 180) * half;
  // Image-left eye sits `dy` lower than the eye line when the head rolls positive.
  if (iris) {
    set(LM.irisA, 500 - half, eyeY - dy);
    set(LM.irisB, 500 + half, eyeY + dy);
  } else {
    set(LM.eyeA[0], 500 - half - 20, eyeY - dy);
    set(LM.eyeA[1], 500 - half + 20, eyeY - dy);
    set(LM.eyeB[0], 500 + half - 20, eyeY + dy);
    set(LM.eyeB[1], 500 + half + 20, eyeY + dy);
  }
  set(LM.chin, 500, chinY);
  set(LM.foreheadTop, 500, topY);
  set(LM.cheekLeft, 380, 650);
  set(LM.cheekRight, 620, 650);
  return {
    landmarks,
    blendshapes: opts.blink ? { eyeBlinkLeft: opts.blink[0], eyeBlinkRight: opts.blink[1] } : undefined,
    matrix: opts.matrix,
  };
}

/** Column-major rotation about the vertical axis. */
const yawMatrix = (deg: number) => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
};

describe('yawFromMatrix', () => {
  it('reads the magnitude of a turn either way', () => {
    expect(Math.abs(yawFromMatrix(yawMatrix(20))!)).toBeCloseTo(20, 5);
    expect(Math.abs(yawFromMatrix(yawMatrix(-12))!)).toBeCloseTo(12, 5);
    expect(yawFromMatrix(yawMatrix(0))!).toBeCloseTo(0, 5);
  });
  it('gives nothing for a short matrix', () => {
    expect(yawFromMatrix([1, 0, 0])).toBeUndefined();
  });
});

describe('measureFace', () => {
  it('finds eyes, chin, centre and an estimated crown in pixels', () => {
    const m = measureFace(face({}), W, H)!;
    expect(m.head.eyeY).toBeCloseTo(500);
    expect(m.head.chinY).toBeCloseTo(900);
    expect(m.head.centreX).toBeCloseTo(500);
    // crown = eye − 0.85 × (chin − eye) = 500 − 340
    expect(m.head.crownY).toBeCloseTo(160);
    expect(m.faceBox.left).toBeCloseTo(380);
    expect(m.faceBox.top).toBeCloseTo(250);
    expect(m.faceBox.width).toBeCloseTo(240);
    expect(m.faceBox.height).toBeCloseTo(650);
  });

  it('measures roll from the eye line', () => {
    expect(measureFace(face({ rollDeg: 0 }), W, H)!.rollDeg).toBeCloseTo(0, 5);
    expect(measureFace(face({ rollDeg: 8 }), W, H)!.rollDeg).toBeCloseTo(8, 5);
    expect(measureFace(face({ rollDeg: -5 }), W, H)!.rollDeg).toBeCloseTo(-5, 5);
  });

  it('falls back to eye corners when the iris points are missing', () => {
    const m = measureFace(face({ iris: false, rollDeg: 4 }), W, H)!;
    expect(m.head.eyeY).toBeCloseTo(500);
    expect(m.rollDeg).toBeCloseTo(4, 5);
  });

  it('turns blink scores into openness', () => {
    const m = measureFace(face({ blink: [0.1, 0.9] }), W, H)!;
    expect(m.leftEyeOpen).toBeCloseTo(0.9);
    expect(m.rightEyeOpen).toBeCloseTo(0.1);
  });

  it('leaves openness and yaw undefined when the model gave none', () => {
    const m = measureFace(face({}), W, H)!;
    expect(m.leftEyeOpen).toBeUndefined();
    expect(m.yawDeg).toBeUndefined();
  });

  it('reports yaw when a pose matrix is present', () => {
    expect(Math.abs(measureFace(face({ matrix: yawMatrix(15) }), W, H)!.yawDeg!)).toBeCloseTo(15, 5);
  });

  it('rejects unusable landmarks', () => {
    expect(measureFace({ landmarks: [] }, W, H)).toBeNull();
    expect(measureFace(face({ eyeY: 950, chinY: 900 }), W, H)).toBeNull();
  });
});

describe('factsFromMeasurement', () => {
  const spec = BUNDLED_SPECS.find((s) => s.widthMm === 35 && s.heightMm === 45)!;

  it('judges a photo that already has the spec shape as it is', () => {
    // 35:45 photo, 1050 px tall; head 650 px of 1050 → 650/1050 × 45 mm.
    const w = 817;
    const h = 1050;
    const m = measureFace(face({ eyeY: 400, chinY: 800, topY: 200 }), 1000, 1000)!;
    // Reuse a measurement but pretend it came from the finished photo.
    const f = factsFromMeasurement(spec, m, w, h);
    const headPx = m.head.chinY - m.head.crownY;
    expect(f.headMm).toBeCloseTo((headPx / h) * 45, 5);
    expect(f.dpi).toBeCloseTo(h / (45 / 25.4), 5);
    expect(f.cropPadded).toBe(false);
  });

  it('treats other shapes as raw captures and reports the auto-fix result', () => {
    const m = measureFace(face({}), W, H)!;
    const f = factsFromMeasurement(spec, m, W, H);
    const mid = (spec.headHeight.min + spec.headHeight.max) / 2;
    expect(f.headMm).toBeCloseTo(mid, 5);
    expect(f.dpi).toBeGreaterThan(0);
  });

  it('flags a crop that runs off the image', () => {
    // Head hard against the top of the frame: the crop needs space above it.
    const m = measureFace(face({ eyeY: 120, chinY: 520, topY: 20 }), W, H)!;
    expect(factsFromMeasurement(spec, m, W, H).cropPadded).toBe(true);
  });

  it('passes roll, yaw and eye openness through', () => {
    const m = measureFace(face({ rollDeg: 3, blink: [0, 0.2], matrix: yawMatrix(5) }), W, H)!;
    const f = factsFromMeasurement(spec, m, W, H);
    expect(f.rollDeg).toBeCloseTo(3, 5);
    expect(Math.abs(f.yawDeg!)).toBeCloseTo(5, 5);
    expect(f.leftEyeOpen).toBeCloseTo(1);
    expect(f.rightEyeOpen).toBeCloseTo(0.8);
  });
});
