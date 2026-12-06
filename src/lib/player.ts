import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type Hls from 'hls.js/light';
import type { Channel } from './channels';

export type PlayState = 'idle' | 'tuning' | 'playing' | 'failed';

const nativeHls = (v: HTMLVideoElement) => v.canPlayType('application/vnd.apple.mpegurl') !== '' && !(window as any).MediaSource;

/**
 * Plays a channel, trying each of its stream links in turn and taking the best quality each offers.
 * A "yt:<channelId or videoId>" link is a YouTube live stream: the page shows YouTube's player for it (`yt`).
 */
export function usePlayer(video: { current: HTMLVideoElement | null }, onFail: () => void) {
  const hls = useRef<Hls | null>(null);
  const token = useRef(0);
  const [state, setState] = useState<PlayState>('idle');
  const [yt, setYt] = useState<string | null>(null);

  const stop = () => { hls.current?.destroy(); hls.current = null; };

  const play = useCallback(async (ch: Channel) => {
    const my = ++token.current;
    const v = video.current!;
    setState('tuning');
    stop();
    setYt(null);
    for (const url of ch.urls) {
      if (my !== token.current) return;
      if (url.startsWith('yt:')) {
        v.removeAttribute('src');
        v.load();
        setYt(url.slice(3));
        setState('playing');
        return;
      }
      const ok = await new Promise<boolean>(async (resolve) => {
        const timer = setTimeout(() => resolve(false), 15000);
        const done = (r: boolean) => { clearTimeout(timer); resolve(r); };
        if (nativeHls(v)) {
          v.src = url;
          v.onloadeddata = () => done(true);
          v.onerror = () => done(false);
          v.play().catch(() => {});
          return;
        }
        const { default: H } = await import('hls.js/light');
        if (my !== token.current) return done(false);
        const h = new H({ maxBufferLength: 20, startLevel: -1 });
        hls.current = h;
        h.on(H.Events.MANIFEST_PARSED, () => {
          h.nextLevel = h.levels.length - 1; // jump straight to the best quality the stream offers
          v.play().catch(() => {});
        });
        h.on(H.Events.FRAG_BUFFERED, () => done(true));
        h.on(H.Events.ERROR, (_e, d) => { if (d.fatal) { h.destroy(); if (hls.current === h) hls.current = null; done(false); } });
        h.loadSource(url);
        h.attachMedia(v);
      });
      if (my !== token.current) return;
      if (ok) { setState('playing'); return; }
    }
    setState('failed');
    onFail();
  }, [onFail]);

  useEffect(() => stop, []);
  return { state, play, yt };
}

/** A small, muted, lowest-quality preview for hover. Returns a cleanup function. */
export async function startPreview(v: HTMLVideoElement, url: string, onPlaying: () => void): Promise<() => void> {
  let h: Hls | null = null;
  let stopped = false;
  v.muted = true;
  v.addEventListener('playing', onPlaying, { once: true });
  if (nativeHls(v)) {
    v.src = url;
    v.play().catch(() => {});
  } else {
    const { default: H } = await import('hls.js/light');
    if (stopped) return () => {};
    h = new H({ startLevel: 0, capLevelToPlayerSize: true, maxBufferLength: 6, maxMaxBufferLength: 8 });
    h.on(H.Events.MANIFEST_PARSED, () => v.play().catch(() => {}));
    h.on(H.Events.ERROR, (_e, d) => { if (d.fatal) h?.destroy(); });
    h.loadSource(url);
    h.attachMedia(v);
  }
  return () => {
    stopped = true;
    h?.destroy();
    v.removeAttribute('src');
    v.load();
  };
}
