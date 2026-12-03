import { useEffect, useRef, useState } from 'react';
import { FileImage } from 'lucide-react';
import { useMapImageUrl } from '../utils/mapImageLoader';

interface PackedMapImageProps {
  pageNumber: number;
  alt: string;
  className?: string;
}

export function PackedMapImage({ pageNumber, alt, className = '' }: PackedMapImageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isVisible, setIsVisible] = useState<boolean>(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || isVisible) return;

    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisible]);

  const { src, error } = useMapImageUrl(pageNumber, isVisible);

  return (
    <div ref={containerRef} className="relative h-full w-full bg-slate-100">
      {src ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          className={className}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-slate-100 text-slate-400">
          <FileImage className="h-6 w-6" aria-hidden="true" />
          <span className="font-mono text-xs tabular-nums">
            {error ? 'Indisponível' : `p. ${pageNumber}`}
          </span>
        </div>
      )}
    </div>
  );
}
