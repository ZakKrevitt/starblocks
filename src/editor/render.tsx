import { useState, useRef, useEffect, type ReactNode } from 'react';
import { Download, Clapperboard, RefreshCw, Film, Video, Check } from 'lucide-react';
import type { Clip } from '../engine/use-capture';
import type { Shot } from './shot';
import { directCinema, directMotion, type Motion } from './motion';
import { Pick } from './controls';

import { Look, type Art } from './look';
import { useQuote, useRequests, type Result } from './request';
const models = [
  ['alibaba/happywan', 'HappyWan'],
  ['alibaba/happywan-prime', 'HappyWan Prime'],
] as const;
const quality = [
  ['480p', '480p'],
  ['720p', '720p'],
  ['1080p', '1080p'],
] as const;

export function Render({
  clip,
  take,
  busy,
  apiBase = '',
  onRenderComplete,
  children,
}: {
  children: ReactNode;
  clip: Clip;
  take: { prompt: string; seconds: number; shape: string; motion: Motion; shot: Shot; fixed: boolean };
  busy: (b: boolean) => void;
  apiBase?: string | null;
  onRenderComplete?: (result: { url: string; id: string }) => void;
}) {
  const [model, setModel] = useState<string>(models[0][0]);
  const [resolution, setResolution] = useState('720p');
  const [audio, setAudio] = useState(false);
  const [mode, setMode] = useState<'cinema' | 'guide'>('cinema');
  const lastFrame = Math.max(11, Math.min(90, Math.round(clip.seconds * 6)) - 1);
  const initialFrame = Math.round((lastFrame * take.shot.pivot) / 1000);
  const [middle, setMiddle] = useState(initialFrame);
  const [direction, setDirection] = useState(take.shot.direction);
  const [natural, setNatural] = useState(true);
  const [prompt, setPrompt] = useState(take.prompt);
  const [art, setArt] = useState<Art>({ uploads: [] });
  const [loading, setLoading] = useState(false);
  const [movie, setMovie] = useState<Result>();
  const uploads = useRef(art.uploads);
  useEffect(
    () => () => {
      for (const image of uploads.current) URL.revokeObjectURL(image.url);
    },
    [],
  );
  const backendBase = apiBase ?? '';
  const requests = useRequests(busy, backendBase);
  const { phase, attempts, reset } = requests;
  const selected = art.selected?.picture;
  const images = selected ? 1 : art.uploads.length;
  const seconds = Math.min(Math.ceil(clip.seconds - 0.04), take.seconds);
  const shot =
    mode === 'cinema'
      ? { direction: direction.trim(), pivot: Math.max(120, Math.min(880, Math.round((1000 * middle) / lastFrame))) }
      : undefined;
  const options = {
    seconds,
    aspect: take.shape,
    resolution,
    model,
    audio,
    storyboard: shot ? true : undefined,
    images: images || undefined,
  };
  const motion = shot || natural ? take.motion : undefined;
  const finalPrompt = shot ? directCinema(prompt, shot.direction, take.motion) : directMotion(prompt, motion);
  const fixed = take.fixed || undefined;
  const match = JSON.stringify([options, fixed, finalPrompt, shot?.pivot, selected?.id ?? art.uploads.map((p) => p.hash)]);
  const existing = attempts.get(match);
  const cached = existing?.state === 'ready';
  const resume = existing?.state === 'accepted' || existing?.state === 'uncertain';
  const enabled = apiBase !== null && clip.seconds >= 2 && location.protocol !== 'file:';
  const { quote, refresh } = useQuote(options, enabled, backendBase);
  const maxPriceCents = quote?.maxPriceCents ?? 300;
  const overLimit = (quote?.cents ?? 0) + (selected?.cents ?? 0) > maxPriceCents;
  async function render() {
    const result = await requests.run(
      'video',
      match,
      { options, prompt: prompt.trim(), motion, shot, fixed, cents: quote?.cents, generated: selected?.id },
      clip.blob,
      selected ? [] : art.uploads,
      refresh,
    );
    if (result) {
      setMovie(result);
      onRenderComplete?.({ url: result.url, id: result.id });
    }
  }
  const pending = phase.kind === 'running' || loading;
  const rendering = phase.kind === 'running' && phase.action === 'video';
  const message =
    clip.seconds < 2
      ? 'Record at least 2 seconds to render.'
      : apiBase === null
        ? 'AI rendering is disabled in 3D-only mode. Download your take or configure apiBase.'
        : location.protocol === 'file:'
          ? 'Run the StarBlocks server to enable OpenRouter rendering. You can still download your take.'
          : !quote
            ? 'Checking render availability…'
            : overLimit
              ? 'The image and video together exceed the $' + (maxPriceCents / 100).toFixed(2) + ' per-render limit. Choose a lower quality.'
              : quote.error;
  return (
    <div className="review-grid">
      <div className="take-media">
        {children}
        {!movie && (
          <Look
            clip={clip.blob}
            aspect={take.shape}
            seconds={seconds}
            prompt={prompt}
            onPrompt={setPrompt}
            art={art}
            change={(a) => {
              uploads.current = a.uploads;
              setArt(a);
              reset();
            }}
            requests={requests}
            onLoading={(v) => {
              setLoading(v);
              busy(v);
            }}
            enabled={enabled}
            apiBase={backendBase}
            refreshVideo={refresh}
          />
        )}
      </div>
      <div className="render">
        <div className="line">
          <h3>Turn this take into a video</h3>
          {!movie && quote?.maxRenders !== undefined && quote.remainingRenders !== undefined && (
            <span className={quote.remainingRenders === 0 ? 'quota-left empty' : 'quota-left'}>
              {quote.remainingRenders} of {quote.maxRenders} free renders left
            </span>
          )}
        </div>
        {movie ? (
          <>
            <video src={movie.url} controls playsInline aria-label="Finished video" />
            <div className="line">
              <a className="action" href={movie.url} download="starblocks-final.mp4">
                <Download size={16} /> Download video
              </a>
              <button
                className="text"
                onClick={() => {
                  setMovie(undefined);
                  reset();
                }}
              >
                Change look
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="detail interpretation" role="group" aria-label="How to use the take">
              <button
                disabled={pending}
                aria-pressed={mode === 'cinema'}
                onClick={() => {
                  setMode('cinema');
                  reset();
                }}
              >
                <Film size={17} /> Cinematic
              </button>
              <button
                disabled={pending}
                aria-pressed={mode === 'guide'}
                onClick={() => {
                  setMode('guide');
                  reset();
                }}
              >
                <Video size={17} /> Full guide
              </button>
            </div>
            <p>
              {shot
                ? 'Three frames set the composition. HappyWan directs the performance and timing.'
                : 'HappyWan follows the movement and timing of your full recording.'}
            </p>
            {shot && (
              <>
                <Storyboard clip={clip} pivot={shot.pivot} />
                <div className="middle-frame">
                  <label htmlFor="middle-frame">Middle frame</label>
                  <input
                    id="middle-frame"
                    type="range"
                    min={Math.round(lastFrame * 0.12)}
                    max={Math.round(lastFrame * 0.88)}
                    value={middle}
                    onChange={(e) => setMiddle(e.target.valueAsNumber)}
                    disabled={pending}
                    aria-valuetext={((middle + 0.5) / 6).toFixed(2) + ' seconds'}
                  />
                  <output htmlFor="middle-frame">{((middle + 0.5) / 6).toFixed(2)} s</output>
                  <button className="text" disabled={pending || middle === initialFrame} onClick={() => setMiddle(initialFrame)}>
                    Reset
                  </button>
                </div>
                <label className="pick">
                  Action and camera
                  <textarea rows={2} maxLength={480} value={direction} onChange={(e) => setDirection(e.target.value)} disabled={pending} />
                </label>
              </>
            )}
            <div className="pair" inert={pending || undefined}>
              <Pick title="Video model" items={models} value={model} change={setModel} />
              <Pick title="Quality" items={quality} value={resolution} change={setResolution} />
            </div>
            <div className="render-options">
              {!shot && (
                <label
                  className="toggle"
                  title="Keep the route and camera move while letting the model smooth out stiff poses and transitions."
                >
                  <input type="checkbox" checked={natural} onChange={(e) => setNatural(e.target.checked)} disabled={pending} />
                  Natural motion
                </label>
              )}
              <label className="toggle">
                <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} disabled={pending} />
                Generate sound
              </label>
            </div>
            {images > 0 && (
              <p className="upload-confirmed">
                <Check size={15} aria-hidden />
                {selected
                  ? 'Using your generated reference image.'
                  : images === 1
                    ? '1 uploaded reference image attached to this render.'
                    : images + ' uploaded reference images attached to this render.'}
              </p>
            )}
            <p role="status">
              {rendering
                ? phase.message
                : phase.kind === 'error' && phase.action === 'video'
                  ? phase.message
                  : cached
                    ? 'This video is already in this tab.'
                    : resume
                      ? 'Check the original request without a new charge.'
                      : (message ??
                        (images
                          ? 'HappyWan receives ' +
                            (selected
                              ? 'your generated reference'
                              : images === 1
                                ? 'your uploaded image'
                                : 'your ' + images + ' uploaded images') +
                            ', your notes and ' +
                            (shot ? 'three frames.' : 'the full take.') +
                            ' Download within 30 minutes.'
                          : shot
                            ? 'StarBlocks sends three stills from your upload and your notes to OpenRouter and Alibaba. Download within 30 minutes.'
                            : 'Rendering sends the clip and prompt to OpenRouter and Alibaba. Download your result within 30 minutes.'))}
            </p>
            {quote?.error && !pending && !cached && !resume ? (
              <button
                className="action"
                onClick={() => {
                  reset();
                  refresh();
                }}
              >
                <RefreshCw size={16} /> Check again
              </button>
            ) : (
              <button
                className="main"
                disabled={pending || existing?.state === 'failed' || !prompt.trim() || (!cached && !resume && (!quote?.cents || !!message))}
                onClick={render}
              >
                <Clapperboard size={18} />
                {rendering
                  ? 'Rendering…'
                  : cached
                    ? 'View video'
                    : resume
                      ? 'Check render'
                      : quote?.cents
                        ? 'Render ' + seconds + ' s · est. $' + (quote.cents / 100).toFixed(2)
                        : 'Render video'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// Approximate the server's 6 fps selection locally so reviewing the shot never uploads it.
function Storyboard({ clip, pivot }: { clip: Clip; pivot: number }) {
  const strip = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const video = document.createElement('video');
    video.muted = video.playsInline = true;
    const positions = [0, pivot / 1000, 1];
    let i = 0;
    const seek = () => {
      const frames = Math.max(1, Math.round(video.duration * 6));
      video.currentTime = (Math.round(positions[i] * (frames - 1)) + 0.5) / 6;
    };
    video.onloadedmetadata = () => (Number.isFinite(video.duration) ? seek() : setFailed(true));
    video.onseeked = () => {
      const canvas = strip.current?.querySelectorAll('canvas')[i];
      if (!canvas || !video.videoWidth) return;
      canvas.width = 420;
      canvas.height = Math.round((420 * video.videoHeight) / video.videoWidth);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (++i < positions.length) seek();
    };
    video.onerror = () => setFailed(true);
    const timer = setTimeout(() => {
      video.src = clip.url;
    }, 90);
    return () => {
      clearTimeout(timer);
      video.onloadedmetadata = video.onseeked = video.onerror = null;
      video.removeAttribute('src');
      video.load();
    };
  }, [clip, pivot]);
  return failed ? null : (
    <div className="storyboard" ref={strip} role="img" aria-label="Approximate opening, action and closing storyboard frames">
      <canvas />
      <canvas />
      <canvas />
    </div>
  );
}
