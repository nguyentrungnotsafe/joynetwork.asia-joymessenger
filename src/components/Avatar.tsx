import React, { useEffect, useState } from 'react';
import { getInitials } from '../shared/validation';
import { AuthImage } from './ui/AuthImage';

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isGroup?: boolean;
  isOnline?: boolean;
}

const sizeClasses: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src,
  size = 'md',
  isGroup = false,
  isOnline = false,
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const showImage = Boolean(src) && !imgError;

  return (
    <div className={`relative shrink-0 ${sizeClasses[size]}`}>
      <div
        className={`w-full h-full flex items-center justify-center font-semibold select-none overflow-hidden ${
          isGroup ? 'rounded-2xl' : 'rounded-full'
        } bg-[#E5E5E5] text-[#111111] dark:bg-[#242424] dark:text-[#F5F5F5] border border-black/5 dark:border-white/10`}
      >
        {showImage ? (
          <AuthImage
            src={src!}
            alt={name}
            onFinalError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <span>{getInitials(name)}</span>
        )}
      </div>
      {isOnline && (
        <span
          aria-label="Đang hoạt động"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#111111] dark:bg-[#F5F5F5] ring-2 ring-[#FFFFFF] dark:ring-[#0A0A0A]"
        />
      )}
    </div>
  );
};
