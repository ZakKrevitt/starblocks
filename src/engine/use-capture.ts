'use client';

import { useEffect, useRef, useState } from 'react';
import fixWebmDuration from 'fix-webm-duration';

// Only the current take lives here. Uploading belongs to the studio wrapper.
const MAX_SECONDS = 60;
const TYPES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
export type Clip = { url: string; blob: Blob; ext: 'mp4' | 'webm'; seconds: number };
type State = 'idle' | 'recording';

const supportedType = () => (typeof MediaRecorder === 'undefined' ? null : (TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null));

export function useCapture(canvas: () => HTMLCanvasElement | null, onRecording?: (on: boolean) => void, onClip?: () => void) {
  const [state, setState] = useState<State>('idle');
  const [seconds, setSeconds] = useState(0);
  const [clip, setClip] = useState<Clip | null>(null);
  const [error, setError] = useState('');
  const [supported, setSupported] = useState(true);
  const rec = useRef<{
    recorder: MediaRecorder;
    started: number;
    timer: ReturnType<typeof setInterval>;
    deadline: ReturnType<typeof setTimeout>;
  } | null>(null);

  useEffect(() => {
    const t = setTimeout(
      () => setSupported(Boolean(supportedType()) && typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype),
      0,
    );
    return () => clearTimeout(t);
  }, []);
  useEffect(() => () => (clip ? URL.revokeObjectURL(clip.url) : undefined), [clip]);
  useEffect(
    () => () => {
      if (rec.current) {
        clearInterval(rec.current.timer);
        clearTimeout(rec.current.deadline);
        if (rec.current.recorder.state !== 'inactive') rec.current.recorder.stop();
      }
    },
    [],
  );

  const stop = () => {
    const r = rec.current;
    if (r && r.recorder.state !== 'inactive') r.recorder.stop();
  };

  const start = (limit = MAX_SECONDS) => {
    const el = canvas();
    const type = supportedType();
    if (!el || !type || rec.current) return;
    setError('');
    setClip(null);
    let stream: MediaStream | undefined;
    try {
      onRecording?.(true);
      stream = el.captureStream(60);
      const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      let started = performance.now();
      recorder.onstop = async () => {
        clearInterval(timer);
        clearTimeout(deadline);
        onRecording?.(false);
        stream?.getTracks().forEach((t) => t.stop());
        rec.current = null;
        if (!chunks.length) {
          setState('idle');
          setError('The browser captured no frames. Try another take.');
          return;
        }
        const length = (performance.now() - started) / 1000;
        const mp4 = type.startsWith('video/mp4');
        let blob = new Blob(chunks, { type: mp4 ? 'video/mp4' : 'video/webm' });
        if (!mp4) blob = await fixWebmDuration(blob, length * 1000, { logger: false }).catch(() => blob);
        const url = URL.createObjectURL(blob);
        const video = document.createElement('video');
        const duration = await new Promise<number>((resolve) => {
          const timer = setTimeout(() => resolve(length), 2000);
          const finish = () => {
            clearTimeout(timer);
            resolve(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : length);
          };
          video.onloadedmetadata = video.onerror = finish;
          video.preload = 'metadata';
          video.src = url;
        });
        video.removeAttribute('src');
        if (duration < 0.25) {
          URL.revokeObjectURL(url);
          setError('Too few frames were captured. Close other demanding apps and try again.');
          setState('idle');
          return;
        }
        setClip({ url, blob, ext: mp4 ? 'mp4' : 'webm', seconds: duration });
        onClip?.();
        setState('idle');
      };
      const timer = setInterval(() => {
        const s = Math.floor((performance.now() - started) / 1000);
        setSeconds(s);
      }, 250);
      // MediaRecorder can spend the first part of a take initializing its encoder.
      // Start the duration countdown from its start event, with a watchdog if it never arrives.
      let deadline = setTimeout(stop, Math.min(limit, MAX_SECONDS) * 1000 + 2000);
      recorder.onstart = () => {
        if (rec.current?.recorder !== recorder) return;
        started = performance.now();
        clearTimeout(deadline);
        deadline = setTimeout(stop, Math.min(limit, MAX_SECONDS) * 1000 - (limit === 15 ? 200 : 0));
        rec.current.deadline = deadline;
      };
      rec.current = { recorder, started, timer, deadline };
      recorder.onerror = () => setError('Recording was interrupted. Try a shorter take.');
      recorder.start(1000);
      setSeconds(0);
      setState('recording');
    } catch {
      if (rec.current) clearInterval(rec.current.timer);
      if (rec.current) clearTimeout(rec.current.deadline);
      rec.current = null;
      stream?.getTracks().forEach((t) => t.stop());
      onRecording?.(false);
      setError('This browser could not start recording. Try a recent version of Chrome or Safari.');
    }
  };

  const discard = () => {
    setClip(null);
    setError('');
  };
  return { state, seconds, clip, error, supported, start, stop, discard };
}
