import React from 'react';
import type { FrameShape, FrameVisualFingerprint } from '../utils/ocrCorrectionsStore';

interface WindowShapePreviewProps {
  shape?: FrameShape;
  fingerprint: FrameVisualFingerprint;
  previewDataUrl?: string;
  size?: 'sm' | 'md';
  showTextSample?: boolean;
}

export const WindowShapePreview: React.FC<WindowShapePreviewProps> = ({
  shape = 'oval',
  fingerprint,
  previewDataUrl,
  size = 'md',
  showTextSample = true,
}) => {
  const fill = `rgb(${fingerprint.fillRgb.join(',')})`;
  const border = `rgb(${fingerprint.borderRgb.join(',')})`;
  const textColor = fingerprint.fillLuma < 120 ? '#F8FAFC' : '#1E293B';

  if (previewDataUrl) {
    return (
      <div
        className={`relative shrink-0 overflow-hidden rounded-md border border-[#334155] bg-[#0B0F17] ${
          size === 'sm' ? 'h-7 w-10' : 'h-14 w-24'
        }`}
      >
        <img
          src={previewDataUrl}
          alt="Образец рамки"
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const cls = size === 'sm' ? 'h-6 w-9 shrink-0' : 'h-14 w-24 shrink-0';

  return (
    <svg
      viewBox="0 0 96 56"
      className={`${cls} rounded bg-[#0B0F17]/70`}
      aria-hidden="true"
    >
      {shape === 'oval' && (
        <>
          <ellipse cx="48" cy="26" rx="40" ry="19" fill={fill} stroke={border} strokeWidth="2.5" />
          <polygon points="34,43 44,44 30,52" fill={fill} stroke={border} strokeWidth="2.2" strokeLinejoin="round" />
          <rect x="33" y="40" width="12" height="5" fill={fill} />
        </>
      )}
      {shape === 'spiky' && (
        <polygon
          points="48,3 56,12 69,6 68,18 84,15 76,26 91,31 76,36 83,47 67,44 62,53 50,45 40,53 35,44 17,48 23,36 6,31 22,25 13,14 29,17 29,6 42,12"
          fill={fill}
          stroke={border}
          strokeWidth="2.3"
          strokeLinejoin="round"
        />
      )}
      {shape === 'thought' && (
        <>
          <ellipse
            cx="48"
            cy="24"
            rx="38"
            ry="17"
            fill={fill}
            stroke={border}
            strokeWidth="2.2"
            strokeDasharray="5 3"
          />
          <circle cx="30" cy="45" r="4" fill={fill} stroke={border} strokeWidth="1.8" />
          <circle cx="20" cy="51" r="2.5" fill={fill} stroke={border} strokeWidth="1.5" />
        </>
      )}
      {shape === 'rect' && (
        <rect x="7" y="8" width="82" height="40" rx="2" fill={fill} stroke={border} strokeWidth="2.5" />
      )}
      {shape === 'dark_box' && (
        <>
          <rect x="7" y="8" width="82" height="40" rx="2" fill={fill} stroke={border} strokeWidth="2.2" />
          <rect x="11" y="12" width="74" height="32" rx="1" fill="none" stroke={border} strokeOpacity="0.35" strokeWidth="1" />
        </>
      )}
      {shape === 'system' && (
        <>
          <rect x="6" y="7" width="84" height="42" rx="5" fill={fill} stroke={border} strokeWidth="2.4" />
          <line x1="12" y1="16" x2="84" y2="16" stroke={border} strokeOpacity="0.55" strokeWidth="1.2" />
          <circle cx="13" cy="11.5" r="1.6" fill={border} />
          <circle cx="19" cy="11.5" r="1.6" fill={border} fillOpacity="0.6" />
          <line x1="25" y1="11.5" x2="54" y2="11.5" stroke={border} strokeWidth="1.4" strokeLinecap="round" />
        </>
      )}
      {shape === 'caption' && (
        <>
          <rect x="7" y="10" width="82" height="36" rx="4" fill={fill} stroke={border} strokeWidth="1.6" strokeDasharray="3 3" />
          <line x1="18" y1="24" x2="78" y2="24" stroke={border} strokeWidth="2.2" strokeLinecap="round" />
          <line x1="24" y1="33" x2="70" y2="33" stroke={border} strokeWidth="2" strokeLinecap="round" />
        </>
      )}

      {showTextSample && shape !== 'caption' && (
        <text
          x="48"
          y={shape === 'system' ? '33' : shape === 'thought' ? '28' : '30'}
          textAnchor="middle"
          fontSize="11"
          fontWeight="700"
          fill={textColor}
          fontFamily="system-ui, sans-serif"
        >
          {shape === 'system' ? 'СТАТУС' : shape === 'dark_box' ? 'ТЕКСТ' : 'АА'}
        </text>
      )}
    </svg>
  );
};
