import React, { useState } from 'react';
import { Disc3, Music2 } from 'lucide-react';

export interface TrackArtworkProps {
  src?: string | null;
  title?: string;
  artist?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  aspect?: 'square' | 'video';
}

const SIZE_CLASSES = {
  xs: 'w-7 h-7 text-[9px]',
  sm: 'w-10 h-10 text-[10px]',
  md: 'w-12 h-12 text-xs',
  lg: 'w-16 h-16 text-sm',
  xl: 'w-24 h-24 text-base',
};

const ASPECT_CLASSES = {
  square: 'aspect-square',
  video: 'aspect-[16/10]',
};

export const TrackArtwork: React.FC<TrackArtworkProps> = ({
  src,
  title = 'Untitled Track',
  artist = 'Unknown Artist',
  size = 'md',
  className = '',
  aspect = 'square',
}) => {
  const [loadError, setLoadError] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  // Generate deterministic subtle initials for center record label
  const getInitials = (text: string) => {
    return text
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || 'DH';
  };

  const hasValidUrl = Boolean(src && src.trim().length > 0 && !src.includes('gsng_'));
  const showImage = hasValidUrl && !loadError;

  return (
    <div
      className={`relative rounded-lg overflow-hidden shrink-0 select-none bg-[#0D1017] border border-[#232938] flex items-center justify-center ${
        SIZE_CLASSES[size]
      } ${ASPECT_CLASSES[aspect]} ${className}`}
    >
      {showImage ? (
        <>
          <img
            src={src!}
            alt={`${title} by ${artist}`}
            loading="lazy"
            onLoad={() => setIsLoaded(true)}
            onError={() => setLoadError(true)}
            className={`w-full h-full object-cover transition-opacity duration-200 ${
              isLoaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
          {!isLoaded && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#0D1017] text-slate-500">
              <Disc3 className="w-1/2 h-1/2 animate-spin text-slate-600" />
            </div>
          )}
        </>
      ) : (
        /* Branded High-End Hardware Artwork Fallback */
        <div className="relative w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#121622] via-[#0b0e17] to-[#07090f] p-1 shadow-inner">
          {/* Subtle Concentric Vinyl Grooves */}
          <div className="absolute inset-1 rounded-full border border-white/[0.04] pointer-events-none" />
          <div className="absolute inset-2 rounded-full border border-white/[0.03] pointer-events-none" />

          {/* Turntable metallic reflection sheen */}
          <div
            className="absolute inset-0 pointer-events-none opacity-20"
            style={{
              background:
                'linear-gradient(135deg, rgba(255,255,255,0.2) 0%, transparent 40%, rgba(255,255,255,0.08) 60%, transparent 100%)',
            }}
          />

          {/* Center Vinyl Label with Initials */}
          <div className="relative z-10 w-3/5 h-3/5 rounded-full bg-gradient-to-tr from-[#1a2336] to-[#0d1424] border border-cyan-500/30 flex items-center justify-center shadow-md">
            <span className="font-black text-cyan-300 font-mono tracking-tight select-none">
              {getInitials(title)}
            </span>
          </div>

          {/* Micro sound indicator */}
          <div className="absolute bottom-1 right-1 opacity-40">
            <Music2 className="w-2.5 h-2.5 text-cyan-400" />
          </div>
        </div>
      )}
    </div>
  );
};
