import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ImgHTMLAttributes,
} from 'react';
import { Image as ImageIcon } from 'lucide-react';
import {
  createMediaSources,
  initializeImageService,
  useImageServiceStatus,
  type CoverVariant,
} from '../lib/image-service';
import { cn } from '../lib/utils_ui';
import { recordPerformanceSample } from '../lib/performance-diagnostics';
import { useDebugVisualFlags } from '../lib/debug-store';

export type CoverPriority = 'high' | 'auto' | 'low';

// `className` is omitted deliberately: this renders a wrapper *and* an image, so
// a single class list is ambiguous and the component would silently drop it.
// Use containerClassName / imageClassName instead — the compiler now says so.
export interface CoverImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'srcSet' | 'sizes' | 'loading' | 'decoding' | 'className'> {
  path: string | null | undefined;
  variant?: CoverVariant;
  priority?: CoverPriority;
  sizes?: string;
  containerClassName?: string;
  containerStyle?: CSSProperties;
  imageClassName?: string;
  imageStyle?: CSSProperties;
  showSkeleton?: boolean;
  skeletonDelayMs?: number;
}

export const CoverImage = forwardRef<HTMLImageElement, CoverImageProps>(function CoverImage(
  {
    path,
    variant = 'card',
    priority = 'auto',
    sizes,
    containerClassName,
    containerStyle,
    imageClassName,
    imageStyle,
    showSkeleton = true,
    skeletonDelayMs = 100,
    alt = '',
    onLoad,
    onError,
    ...imageProps
  },
  forwardedRef,
) {
  const service = useImageServiceStatus();
  const debugVisualFlags = useDebugVisualFlags();
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [decoded, setDecoded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showDelayedSkeleton, setShowDelayedSkeleton] = useState(false);
  const debugMetaRef = useRef<{
    width: number;
    height: number;
    paintMs: number;
  } | null>(null);
  const remote = Boolean(path && /^https?:\/\//iu.test(path));
  const loadStartedAtRef = useRef(performance.now());
  const reportedSourceRef = useRef('');

  useImperativeHandle(forwardedRef, () => imageRef.current as HTMLImageElement, []);

  useEffect(() => {
    if (!path || remote || service?.configured) return;
    void initializeImageService().catch((error) => {
      console.error('[Image Service] Initialization failed:', error);
      setFailed(true);
    });
  }, [path, remote, service?.configured]);

  const sources = useMemo(
    () => createMediaSources(path, variant),
    [path, service?.protocolBase, service?.generation, variant],
  );
  const forceFallback =
    import.meta.env.MODE !== 'production' && debugVisualFlags.forceCoverFallback;
  const showFallback = forceFallback || failed || !path;
  const selectedSrc = showFallback ? null : sources.src;
  const fallbackLabelled = Boolean(alt)
    && imageProps['aria-hidden'] !== true
    && imageProps['aria-hidden'] !== 'true';

  // This resets on the *requested* source, never on `selectedSrc`. Keying it to
  // `selectedSrc` fed the fallback swap back into the reset: an errored cover
  // set `failed`, which changed `selectedSrc`, which re-ran this effect, which
  // cleared `failed` and pointed the element back at the source that had just
  // failed — an unbounded reload loop that also starved every other cover.
  useEffect(() => {
    loadStartedAtRef.current = performance.now();
    reportedSourceRef.current = '';
    setDecoded(false);
    setFailed(false);
    setShowDelayedSkeleton(false);
    if (!path) {
      setDecoded(true);
    }
  }, [path, sources.src]);

  // Keyed to `decoded` so a cover that paints inside the delay cancels its
  // timer: otherwise every fast (cached) cover re-rendered once, 100 ms after
  // mounting, to set a flag that `showLoading` then ignores.
  useEffect(() => {
    if (!path || decoded || showFallback) return;
    const timer = window.setTimeout(() => setShowDelayedSkeleton(true), skeletonDelayMs);
    return () => window.clearTimeout(timer);
  }, [path, sources.src, skeletonDelayMs, decoded, showFallback]);

  const reveal = useCallback(async (image: HTMLImageElement) => {
    const decodeStartedAt = performance.now();
    try {
      if (typeof image.decode === 'function') await image.decode();
    } catch {
      // A completed image can reject decode() in older WKWebView builds. The
      // natural dimensions below remain the reliable success signal.
    }
    if (image.naturalWidth > 0) {
      setDecoded(true);
      if (reportedSourceRef.current !== image.currentSrc) {
        reportedSourceRef.current = image.currentSrc;
        const decodedAt = performance.now();
        recordPerformanceSample('image', `decode:${variant}`, decodedAt - decodeStartedAt, {
          remote,
          width: image.naturalWidth,
          height: image.naturalHeight,
        });
        if (import.meta.env.MODE !== 'production') {
          debugMetaRef.current = {
            width: image.naturalWidth,
            height: image.naturalHeight,
            paintMs: Math.round((decodedAt - loadStartedAtRef.current) * 10) / 10,
          };
        }
        requestAnimationFrame(() => {
          recordPerformanceSample('image', `visible-paint:${variant}`, performance.now() - loadStartedAtRef.current, {
            remote,
          });
        });
      }
      return;
    }
    // Some WebKit builds fire `load` before dimensions are decoded when the
    // renderer is under pressure. Give the browser one extra frame to publish
    // naturalWidth, then treat the cover as broken rather than leaving the
    // skeleton spinning over an image that is never going to paint.
    requestAnimationFrame(() => {
      if (image.naturalWidth > 0) setDecoded(true);
      else setFailed(true);
    });
  }, [remote, variant]);

  const attachImage = useCallback((node: HTMLImageElement | null) => {
    imageRef.current = node;
    if (node?.complete && node.naturalWidth > 0) void reveal(node);
  }, [reveal]);

  // A cached cover can finish loading before the reset effect above commits, so
  // no further `load` event is coming and nothing else would clear the
  // skeleton. The element is only ever `complete` for the src React has already
  // committed, so revealing here cannot show a stale image.
  useEffect(() => {
    const image = imageRef.current;
    if (decoded || failed || !image?.complete || image.naturalWidth === 0) return;
    void reveal(image);
  }, [decoded, failed, reveal, selectedSrc]);

  const handleLoad: NonNullable<ImgHTMLAttributes<HTMLImageElement>['onLoad']> = (event) => {
    recordPerformanceSample('image', `load:${variant}`, performance.now() - loadStartedAtRef.current, {
      remote,
    });
    void reveal(event.currentTarget);
    onLoad?.(event);
  };

  const handleError: NonNullable<ImgHTMLAttributes<HTMLImageElement>['onError']> = (event) => {
    setFailed(true);
    setDecoded(true);
    onError?.(event);
  };

  const waitingForService = Boolean(path && !remote && !service?.configured && !failed);
  const showLoading = showSkeleton && showDelayedSkeleton && !showFallback && (!decoded || waitingForService);

  return (
    <span
      // `isolate` keeps the skeleton/image z-indexes below scoped to this
      // wrapper. Without it the image's z-[1] competes in the *caller's*
      // stacking context and paints over sibling overlays (badges, gradients)
      // that are rendered after the cover and expect to sit on top of it.
      className={cn('relative isolate block overflow-hidden', containerClassName)}
      style={containerStyle}
      data-cover-variant={variant}
    >
      {showLoading && <span className="cover-skeleton absolute inset-0 z-0" aria-hidden="true" />}
      {showFallback ? (
        <span
          className={cn('cover-fallback relative z-[1] block h-auto w-[300px] overflow-hidden', imageClassName)}
          style={imageStyle}
          role={fallbackLabelled ? 'img' : undefined}
          aria-label={fallbackLabelled ? alt : undefined}
          aria-hidden={fallbackLabelled ? imageProps['aria-hidden'] : true}
        >
          <span className="cover-fallback-content" aria-hidden="true">
            <ImageIcon className="cover-fallback-icon" />
            <span className="cover-fallback-label">No cover</span>
          </span>
        </span>
      ) : (
        <img
          {...imageProps}
          ref={attachImage}
          src={sources.src}
          srcSet={sources.srcSet}
          sizes={sizes ?? sources.sizes}
          alt={alt}
          loading={priority === 'high' ? 'eager' : 'lazy'}
          fetchPriority={priority}
          decoding="async"
          onLoad={handleLoad}
          onError={handleError}
          className={cn(
            'relative z-[1] transition-opacity duration-[120ms]',
            decoded ? 'opacity-100' : 'opacity-0',
            imageClassName,
          )}
          style={imageStyle}
        />
      )}
      {import.meta.env.MODE !== 'production' && debugVisualFlags.coverOverlays && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-1 top-1 z-[3] max-w-[calc(100%-8px)] truncate rounded bg-black/85 px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-tight text-cyan-200 ring-1 ring-cyan-400/40"
        >
          {variant}
          {' · '}
          {forceFallback || failed || !path ? 'fb' : remote ? 'http' : 'media://'}
          {debugMetaRef.current
            ? ` · ${debugMetaRef.current.width}×${debugMetaRef.current.height} · ${debugMetaRef.current.paintMs}ms`
            : ''}
        </span>
      )}
    </span>
  );
});

export default CoverImage;
