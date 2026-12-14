import { useEffect, useRef, useState } from 'react';
import { Download, ImagePlus, Sparkles, X, Check, RefreshCw } from 'lucide-react';
import { prepareUpload } from './uploads';
import { useQuote, type Result, type Picture, type useRequests } from './request';

type Chosen = { picture: Result; match: string };
export type Art = { uploads: Picture[]; selected?: Chosen };
function Preview({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) {
  return <img src={src} alt={alt} onError={onError} />;
}
export function Look({
  clip,
  aspect,
  seconds,
  prompt,
  onPrompt,
  art,
  change,
  requests,
  onLoading,
  enabled,
  apiBase,
  refreshVideo,
}: {
  clip: Blob;
  aspect: string;
  seconds: number;
  prompt: string;
  onPrompt: (value: string) => void;
  art: Art;
  change: (value: Art) => void;
  requests: ReturnType<typeof useRequests>;
  onLoading: (v: boolean) => void;
  enabled: boolean;
  apiBase: string;
  refreshVideo: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const dropzone = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [drag, setDrag] = useState(false);
  const { uploads, selected } = art;
  const { run, attempts, phase } = requests;
  const options = { kind: 'image', aspect, seconds, images: uploads.length || undefined };
  const match = JSON.stringify([options, prompt.trim(), uploads.map((p) => p.hash)]);
  const { quote, refresh } = useQuote(options, enabled, apiBase);
  const existing = attempts.get(match);
  const cached = existing?.state === 'ready';
  const ready = selected?.match === match;
  const resume = existing?.state === 'uncertain' || existing?.state === 'accepted';
  const generating = phase.kind === 'running' && phase.action === 'image';
  const disabled = phase.kind === 'running' || loading;
  const busy = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  function modify(next: Picture[], feedback = '') {
    requests.reset();
    setNotice(feedback);
    change({ uploads: next });
  }
  async function add(files: File[]) {
    if (disabled || busy.current) return;
    setError('');
    if (!files.length) {
      setError('Save that image to your device first, then upload or drop the file here.');
      return;
    }
    if (files.length + uploads.length > 3) {
      setError('Use up to three images. Remove one to make room.');
      return;
    }
    busy.current = true;
    onLoading(true);
    setLoading(true);
    setNotice('');
    const added: Picture[] = [];
    try {
      for (const file of files) {
        const picture = await prepareUpload(file);
        if ([...uploads, ...added].some((p) => p.hash === picture.hash)) {
          URL.revokeObjectURL(picture.url);
          throw Error('This image is already included.');
        }
        added.push(picture);
      }
      if (!live.current) {
        for (const p of added) URL.revokeObjectURL(p.url);
        return;
      }
      const next = [...uploads, ...added];
      modify(next, added.length === 1 ? 'Reference image added.' : added.length + ' reference images added.');
      requestAnimationFrame(() => dropzone.current?.scrollIntoView({ block: 'nearest' }));
    } catch (e) {
      for (const p of added) URL.revokeObjectURL(p.url);
      setError(e instanceof Error ? e.message : 'Choose another image.');
    } finally {
      busy.current = false;
      if (live.current) {
        setLoading(false);
        onLoading(false);
      }
    }
  }
  async function generate() {
    setError('');
    const picture = await run('image', match, { options, prompt: prompt.trim(), cents: quote?.cents }, clip, uploads, () => {
      refresh();
      refreshVideo();
    });
    if (picture) {
      change({ uploads, selected: { picture, match } });
      requestAnimationFrame(() => preview.current?.scrollIntoView({ block: 'nearest' }));
    }
  }
  return (
    <div
      className="look"
      onPaste={(e) => {
        const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
        if (!files.length) return;
        e.preventDefault();
        void add(files);
      }}
    >
      <label className="pick">
        Describe the final look
        <textarea
          rows={3}
          maxLength={1200}
          value={prompt}
          onChange={(e) => {
            requests.reset();
            onPrompt(e.target.value);
          }}
          disabled={disabled}
        />
      </label>
      <div className="line reference-title">
        <h3>Reference images</h3>
        <span className={uploads.length ? 'upload-count' : undefined}>
          {uploads.length ? uploads.length + ' of 3 attached' : 'Optional'}
        </span>
      </div>
      <input
        ref={picker}
        className="sr-file"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif,.jpg,.jpeg,.png,.webp"
        multiple
        onChange={(e) => {
          const picked = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (picked.length) void add(picked);
        }}
      />
      <div
        ref={dropzone}
        className="art-drop"
        data-drag={drag}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDrag(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          void add(Array.from(e.dataTransfer.files));
        }}
      >
        {uploads.map((p, i) => (
          <div className="upload-thumb" key={p.hash}>
            <Preview
              src={p.url}
              alt={'Uploaded reference ' + (i + 1)}
              onError={() => setError('Preview could not be shown. Remove and try another image.')}
            />
            <span className="upload-meta">
              <Check size={13} aria-hidden />
              <span>
                Ref {i + 1}
                {p.width && p.height ? ' · ' + p.width + '×' + p.height : ''}
              </span>
            </span>
            <button
              type="button"
              disabled={disabled}
              aria-label={'Remove image ' + (i + 1)}
              onClick={() => {
                setError('');
                URL.revokeObjectURL(p.url);
                modify(uploads.filter((q) => q !== p));
              }}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        {uploads.length < 3 && (
          <button
            type="button"
            className="upload-btn"
            disabled={disabled}
            onClick={() => picker.current?.click()}
            aria-label="Upload images"
          >
            <ImagePlus size={21} />
            <span>
              {loading ? 'Preparing…' : uploads.length ? 'Add' : 'Upload images'}
              {!uploads.length && <small>JPG, PNG or WebP · Drop, paste or browse</small>}
            </span>
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {(loading || uploads.length > 0) && !error && (
        <p className="upload-confirmed" role="status">
          <Check size={15} aria-hidden />
          <span>
            {loading
              ? 'Preparing image for your take…'
              : selected
                ? 'Using your generated image instead of ' +
                  (uploads.length === 1 ? 'the uploaded image.' : 'your ' + uploads.length + ' uploaded images.')
                : notice && uploads.length === 1
                  ? '1 style reference added and ready for your render.'
                  : uploads.length === 1
                    ? '1 style reference ready for your render.'
                    : uploads.length + ' style references ready for your render.'}
          </span>
        </p>
      )}
      {selected && (
        <div ref={preview} className="art-preview">
          <Preview src={selected.picture.url} alt="Nano Banana Pro reference for the final video" />
          <div className="line">
            <span>
              <Check size={16} /> Using generated image
            </span>
            <a
              className="tool"
              href={selected.picture.url}
              download="starblocks-reference.jpg"
              aria-label="Download reference"
              title="Download reference"
            >
              <Download size={17} />
            </a>
            <button
              className="tool"
              disabled={disabled}
              onClick={() => change({ uploads })}
              aria-label="Remove generated image"
              title="Remove generated image"
            >
              <X size={18} />
            </button>
          </div>
        </div>
      )}
      {(!ready || generating) && (
        <button
          className="action generate-art"
          disabled={disabled || !prompt.trim() || (!cached && !resume && (!quote?.cents || existing?.state === 'failed'))}
          onClick={generate}
        >
          <Sparkles size={17} />
          {generating
            ? 'Creating reference…'
            : cached
              ? 'Use generated image'
              : resume
                ? 'Check image'
                : selected
                  ? 'Update reference'
                  : 'Generate with Nano Banana Pro'}
          {!generating && !resume && !cached && quote?.cents && <span>${(quote.cents / 100).toFixed(2)} hold</span>}
        </button>
      )}
      <p role="status">
        {phase.kind !== 'idle' && phase.action === 'image'
          ? phase.message
          : ready
            ? 'HappyWan will use this image with the take. Edit the description to create another look.'
            : !enabled
              ? 'Image generation requires a configured StarBlocks backend and a take of at least 2 seconds.'
              : (quote?.error ??
                (selected
                  ? 'Your previous image stays selected until you update or remove it.'
                  : uploads.length
                    ? 'Render with your images, or send them with the opening frame to Nano Banana Pro for a 2K reference.'
                    : 'Generate a 2K reference image from the opening frame and your description via OpenRouter.'))}
      </p>
      {quote?.error && !disabled && !ready && (
        <button className="text" onClick={refresh}>
          <RefreshCw size={14} /> Check availability
        </button>
      )}
    </div>
  );
}
