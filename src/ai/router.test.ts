import { describe, expect, it } from 'vitest';
import {
  CloudConsentRequired,
  HybridRouter,
  NoModelAvailable,
  recordRoute,
  type Availability,
  type ModelBackend,
  type ModelRequest,
  type Where,
} from './router';

/** A scripted model that records how often it was called. */
class FakeModel implements ModelBackend {
  calls = 0;
  constructor(
    readonly where: Where,
    private status: Availability | Error = 'available',
    private reply: string | Error = `{"from":"${where}"}`,
  ) {}
  async availability(): Promise<Availability> {
    if (this.status instanceof Error) throw this.status;
    return this.status;
  }
  async generate(): Promise<string> {
    this.calls++;
    if (this.reply instanceof Error) throw this.reply;
    return this.reply;
  }
}

const photo: ModelRequest = { prompt: 'check', image: { mimeType: 'image/jpeg', base64: 'AAAA' } };
const textOnly: ModelRequest = { prompt: 'extract spec from public page text' };
const local = { prefer: 'on-device' as const, cloudAllowed: false };
const withCloud = { prefer: 'on-device' as const, cloudAllowed: true };

describe('HybridRouter', () => {
  it('runs on-device when available and never touches the cloud', async () => {
    const device = new FakeModel('on-device');
    const cloud = new FakeModel('cloud');
    const r = await new HybridRouter(device, cloud).run(photo, withCloud);
    expect(r).toEqual({ text: '{"from":"on-device"}', where: 'on-device' });
    expect(cloud.calls).toBe(0);
  });

  it('falls back to the cloud when on-device is unavailable and the user allowed it', async () => {
    const cloud = new FakeModel('cloud');
    const r = await new HybridRouter(new FakeModel('on-device', 'unavailable'), cloud).run(photo, withCloud);
    expect(r.where).toBe('cloud');
    expect(r.fallbackReason).toMatch(/not supported/);
  });

  it('falls back when the on-device call fails', async () => {
    const r = await new HybridRouter(new FakeModel('on-device', 'available', new Error('quota')), new FakeModel('cloud')).run(
      photo,
      withCloud,
    );
    expect(r.where).toBe('cloud');
    expect(r.fallbackReason).toMatch(/quota/);
  });

  it('treats a throwing availability probe and a missing model as unavailable', async () => {
    const router = new HybridRouter(new FakeModel('on-device', new Error('no API')), new FakeModel('cloud'));
    expect(await router.onDeviceStatus(photo)).toBe('unavailable');
    expect((await new HybridRouter(null, new FakeModel('cloud')).run(photo, withCloud)).where).toBe('cloud');
  });

  it('reports a model that is still downloading', async () => {
    const r = await new HybridRouter(new FakeModel('on-device', 'downloading'), new FakeModel('cloud')).run(photo, withCloud);
    expect(r.fallbackReason).toBe('on-device model is downloading');
  });

  it('never sends a photo to the cloud without consent', async () => {
    const cloud = new FakeModel('cloud');
    const router = new HybridRouter(new FakeModel('on-device', 'unavailable'), cloud);
    await expect(router.run(photo, local)).rejects.toBeInstanceOf(CloudConsentRequired);
    await expect(router.run({ ...textOnly, sensitive: true }, local)).rejects.toBeInstanceOf(CloudConsentRequired);
    expect(cloud.calls).toBe(0);
  });

  it('lets non-sensitive text fall back without consent', async () => {
    const r = await new HybridRouter(new FakeModel('on-device', 'downloadable'), new FakeModel('cloud')).run(textOnly, local);
    expect(r.where).toBe('cloud');
  });

  it('goes straight to the cloud for a second opinion, with consent only', async () => {
    const device = new FakeModel('on-device');
    const router = new HybridRouter(device, new FakeModel('cloud'));
    expect((await router.run(photo, { prefer: 'cloud', cloudAllowed: true })).where).toBe('cloud');
    expect(device.calls).toBe(0);
    await expect(router.run(photo, { prefer: 'cloud', cloudAllowed: false })).rejects.toBeInstanceOf(CloudConsentRequired);
  });

  it('errors clearly when there is no model at all', async () => {
    await expect(new HybridRouter(new FakeModel('on-device', 'unavailable'), null).run(photo, withCloud)).rejects.toBeInstanceOf(
      NoModelAvailable,
    );
    await expect(new HybridRouter(null, null).run(textOnly, { prefer: 'cloud', cloudAllowed: true })).rejects.toBeInstanceOf(
      NoModelAvailable,
    );
  });

  it('counts where calls ran', () => {
    let s = { onDevice: 0, cloud: 0 };
    s = recordRoute(s, { text: '', where: 'on-device' });
    s = recordRoute(s, { text: '', where: 'cloud' });
    s = recordRoute(s, { text: '', where: 'on-device' });
    expect(s).toEqual({ onDevice: 2, cloud: 1 });
  });
});
