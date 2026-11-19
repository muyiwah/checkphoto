/**
 * Hybrid routing: on-device first, cloud as the fallback.
 *
 * The router knows nothing about Firebase; it talks to two `ModelBackend`s
 * (see `firebaseBackends.ts` for the real ones, tests use fakes). It enforces
 * the privacy promise: a request that carries the user's photo only goes to
 * the cloud when the user has allowed it for that request.
 */

export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable';
export type Where = 'on-device' | 'cloud';

export interface ImagePart {
  mimeType: 'image/jpeg' | 'image/png';
  /** Base64 without the `data:` prefix. */
  base64: string;
}

export interface ModelRequest {
  prompt: string;
  image?: ImagePart;
  /** JSON schema for structured output (both tiers support it). */
  responseSchema?: unknown;
  /**
   * Private data (the user's photo, personal text). Defaults to true when an
   * image is attached. Sensitive requests need cloud consent to leave the device.
   */
  sensitive?: boolean;
}

export interface ModelBackend {
  readonly where: Where;
  availability(req: ModelRequest): Promise<Availability>;
  generate(req: ModelRequest): Promise<string>;
}

export interface RoutePolicy {
  /** 'cloud' = the opt-in "second opinion". */
  prefer: Where;
  /** The user agreed to send this request's data to the cloud. */
  cloudAllowed: boolean;
}

export interface RoutedResult {
  text: string;
  where: Where;
  /** Why the cloud was used when on-device was preferred. */
  fallbackReason?: string;
}

/** On-device can't run and the request may not leave the device without the user's OK. */
export class CloudConsentRequired extends Error {
  constructor(readonly reason: string) {
    super(`Cloud consent required: ${reason}`);
    this.name = 'CloudConsentRequired';
  }
}

export class NoModelAvailable extends Error {
  constructor(readonly reason: string) {
    super(`No model available: ${reason}`);
    this.name = 'NoModelAvailable';
  }
}

const isSensitive = (req: ModelRequest) => req.sensitive ?? req.image !== undefined;

const describe = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class HybridRouter {
  constructor(
    private readonly onDevice: ModelBackend | null,
    private readonly cloud: ModelBackend | null,
  ) {}

  /** Whether on-device inference can run right now for this kind of request. */
  async onDeviceStatus(req: ModelRequest): Promise<Availability> {
    if (!this.onDevice) return 'unavailable';
    try {
      return await this.onDevice.availability(req);
    } catch {
      return 'unavailable';
    }
  }

  async run(req: ModelRequest, policy: RoutePolicy): Promise<RoutedResult> {
    const mayUseCloud = this.cloud !== null && (policy.cloudAllowed || !isSensitive(req));

    if (policy.prefer === 'cloud') {
      if (!this.cloud) throw new NoModelAvailable('no cloud model configured');
      if (!mayUseCloud) throw new CloudConsentRequired('second opinion needs your OK to send the photo');
      return { text: await this.cloud.generate(req), where: 'cloud' };
    }

    const status = await this.onDeviceStatus(req);
    let reason: string;
    if (status === 'available') {
      try {
        return { text: await this.onDevice!.generate(req), where: 'on-device' };
      } catch (e) {
        reason = `on-device model failed: ${describe(e)}`;
      }
    } else {
      reason = status === 'unavailable' ? 'on-device model not supported here' : `on-device model is ${status}`;
    }

    if (!this.cloud) throw new NoModelAvailable(reason);
    if (!mayUseCloud) throw new CloudConsentRequired(reason);
    return { text: await this.cloud.generate(req), where: 'cloud', fallbackReason: reason };
  }
}

/** Running totals for the "checked privately / cloud calls saved" counters. */
export interface RouteStats {
  onDevice: number;
  cloud: number;
}

export const recordRoute = (s: RouteStats, r: RoutedResult): RouteStats =>
  r.where === 'on-device' ? { ...s, onDevice: s.onDevice + 1 } : { ...s, cloud: s.cloud + 1 };
