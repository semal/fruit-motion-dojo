import { afterEach, describe, expect, it, vi } from 'vitest';
import { HandTracker, TrackerStatus } from '../handTracker';

function makeMockVideo() {
  return {
    srcObject: null as MediaStream | null,
    readyState: 4,
    videoWidth: 640,
    videoHeight: 480,
    currentTime: 0,
    play: vi.fn().mockResolvedValue(undefined),
  } as unknown as HTMLVideoElement;
}

function makeMockStream() {
  const stop = vi.fn();
  const stream = {
    getTracks: () => [{ stop }],
  } as unknown as MediaStream;
  return { stream, stop };
}

function setNavigatorMediaDevices(getUserMedia: ReturnType<typeof vi.fn> | undefined): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: getUserMedia ? { mediaDevices: { getUserMedia } } : {},
  });
  return () => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'navigator', originalDescriptor);
    } else {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete (globalThis as Record<string, unknown>).navigator;
    }
  };
}

describe('HandTracker.setQuality error resilience (P2-01)', () => {
  let restoreNavigator: (() => void) | null = null;

  afterEach(() => {
    restoreNavigator?.();
    restoreNavigator = null;
    vi.restoreAllMocks();
  });

  it('gracefully degrades to error status without unhandled rejection when getUserMedia fails during quality switch', async () => {
    const video = makeMockVideo();
    const statusChanges: Array<{ status: TrackerStatus; msg: string }> = [];
    const tracker = new HandTracker(video, {
      onStatusChange: (status, msg) => statusChanges.push({ status, msg }),
    });

    const { stream: oldStream, stop: stopOldTrack } = makeMockStream();
    const internal = tracker as unknown as {
      status: TrackerStatus;
      stream: MediaStream | null;
      fps: number;
      inferenceMs: number;
      effectiveResLabel: string;
    };
    internal.status = 'ready';
    internal.stream = oldStream;
    internal.fps = 30;
    internal.inferenceMs = 14;
    internal.effectiveResLabel = '640×480';
    video.srcObject = oldStream;

    const getUserMedia = vi.fn().mockRejectedValue(new Error('Device in use (NotReadableError)'));
    restoreNavigator = setNavigatorMediaDevices(getUserMedia);

    const ok = await tracker.setQuality('hd');

    expect(ok).toBe(false);
    expect(stopOldTrack).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(video.srcObject).toBeNull();
    expect(tracker.getStatus()).toBe('error');
    expect(tracker.getStatusMessage()).toContain('切换摄像头画质失败');
    expect(tracker.getStatusMessage()).toContain('鼠标');
    expect(statusChanges).toHaveLength(1);
    expect(statusChanges[0].status).toBe('error');

    const diag = tracker.getDiagnostics();
    expect(diag.fps).toBe(0);
    expect(diag.inferenceMs).toBe(0);
    expect(diag.effectiveResolution).toBe('--');
  });

  it('reports permission denial clearly when getUserMedia rejects with NotAllowedError', async () => {
    const video = makeMockVideo();
    const tracker = new HandTracker(video);
    const { stream: oldStream } = makeMockStream();
    const internal = tracker as unknown as { status: TrackerStatus; stream: MediaStream | null };
    internal.status = 'ready';
    internal.stream = oldStream;

    const getUserMedia = vi.fn().mockRejectedValue(new Error('NotAllowedError: Permission denied'));
    restoreNavigator = setNavigatorMediaDevices(getUserMedia);

    const ok = await tracker.setQuality('fast');

    expect(ok).toBe(false);
    expect(tracker.getStatus()).toBe('error');
    expect(tracker.getStatusMessage()).toContain('权限被拒绝');
    expect(tracker.getStatusMessage()).toContain('鼠标');
  });

  it('rebinds new camera stream cleanly and stays ready when getUserMedia succeeds', async () => {
    const video = makeMockVideo();
    const tracker = new HandTracker(video);
    const { stream: oldStream, stop: stopOldTrack } = makeMockStream();
    const { stream: newStream } = makeMockStream();

    const internal = tracker as unknown as { status: TrackerStatus; stream: MediaStream | null };
    internal.status = 'ready';
    internal.stream = oldStream;
    video.srcObject = oldStream;

    const getUserMedia = vi.fn().mockResolvedValue(newStream);
    restoreNavigator = setNavigatorMediaDevices(getUserMedia);

    const ok = await tracker.setQuality('hd');

    expect(ok).toBe(true);
    expect(stopOldTrack).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        video: expect.objectContaining({
          width: { ideal: 960 },
          height: { ideal: 540 },
        }),
      }),
    );
    expect(video.srcObject).toBe(newStream);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(tracker.getStatus()).toBe('ready');
  });

  it('does not invoke getUserMedia when tracker is idle or preset is unchanged', async () => {
    const video = makeMockVideo();
    const tracker = new HandTracker(video);
    const getUserMedia = vi.fn();
    restoreNavigator = setNavigatorMediaDevices(getUserMedia);

    expect(await tracker.setQuality('balanced')).toBe(true);
    expect(await tracker.setQuality('hd')).toBe(true);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(tracker.getStatus()).toBe('idle');
  });
});
