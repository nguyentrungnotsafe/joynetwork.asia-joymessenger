import React from 'react';

interface JoyLogoProps {
  size?: number;
  className?: string;
}

export const JoyLogo: React.FC<JoyLogoProps> = ({ size = 40, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect
        width="512"
        height="512"
        rx="128"
        className="fill-[#111111] dark:fill-[#F5F5F5]"
      />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M256 116C173.2 116 106 174.6 106 247C106 287.9 127.4 324.4 160.9 348.3L142.9 391.8C140.3 398.1 146.7 404.3 152.9 401.4L206.1 376.6C222 379.9 238.8 381.6 256 381.6C338.8 381.6 406 323 406 250.6C406 178.2 338.8 116 256 116ZM197.5 262.8C202.8 260.3 209.1 262.4 211.6 267.7C220.6 286.4 237.4 296.6 256 296.6C274.6 296.6 291.4 286.4 300.4 267.7C302.9 262.4 309.2 260.3 314.5 262.8C319.8 265.3 321.9 271.6 319.4 276.9C306.6 303.4 282.7 318.4 256 318.4C229.3 318.4 205.4 303.4 192.6 276.9C190.1 271.6 192.2 265.3 197.5 262.8Z"
        className="fill-[#FFFFFF] dark:fill-[#0A0A0A]"
      />
    </svg>
  );
};
