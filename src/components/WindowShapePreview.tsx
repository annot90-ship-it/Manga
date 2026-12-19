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
  const isDark = fingerprint.fillLuma < 120;
  const textColor = isDark ? '#F8FAFC' : '#1E293B';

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

  const sampleText = (() => {
    switch (shape) {
      case 'system':
        return 'СТАТУС';
      case 'system_quest':
        return 'КВЕСТ';
      case 'system_alert':
        return 'ШТРАФ!';
      case 'system_reward':
        return 'НАГРАДА';
      case 'dark_box':
        return 'ТЕКСТ';
      case 'floating_black':
        return 'НАРРАТИВ';
      case 'floating_color':
        return 'СЦЕНА';
      case 'chapter_title':
        return 'ГЛАВА 1';
      case 'scroll_panel':
        return 'СВИТОК';
      case 'phone_message':
        return 'Привет!';
      case 'radio_box':
        return 'ЭФИР';
      default:
        return 'АА';
    }
  })();

  const hideSample = shape === 'caption' || shape === 'chat_blue';

  return (
    <svg
      viewBox="0 0 96 56"
      className={`${cls} rounded bg-[#0B0F17]/80`}
      aria-hidden="true"
    >
      {shape === 'oval' && (
        <>
          <ellipse cx="48" cy="25" rx="39" ry="18" fill={fill} stroke={border} strokeWidth="2.4" />
          <polygon points="34,41 44,42 30,52" fill={fill} stroke={border} strokeWidth="2.1" strokeLinejoin="round" />
          <rect x="33" y="38" width="12" height="5" fill={fill} />
        </>
      )}

      {shape === 'round_circle' && (
        <>
          <circle cx="48" cy="27" r="20" fill={fill} stroke={border} strokeWidth="2.4" />
          <polygon points="44,45 52,45 48,54" fill={fill} stroke={border} strokeWidth="2" strokeLinejoin="round" />
          <rect x="43" y="42" width="10" height="5" fill={fill} />
        </>
      )}

      {shape === 'spiky' && (
        <polygon
          points="48,3 56,12 69,6 68,18 84,15 76,26 91,31 76,36 83,47 67,44 62,53 50,45 40,53 35,44 17,48 23,36 6,31 22,25 13,14 29,17 29,6 42,12"
          fill={fill}
          stroke={border}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      )}

      {shape === 'jagged_burst' && (
        <polygon
          points="48,2 51,9 55,3 57,10 62,4 63,11 69,6 69,13 76,9 75,16 83,14 80,21 89,20 84,26 93,28 85,32 92,37 83,38 88,45 78,43 81,50 72,46 72,53 64,48 62,54 56,48 51,55 47,48 41,54 38,47 31,53 30,46 22,50 24,43 15,45 19,38 9,37 16,32 7,28 16,25 10,19 19,19 16,12 25,14 24,7 32,12 33,5 40,10 42,3"
          fill={fill}
          stroke={border}
          strokeWidth="2.8"
          strokeLinejoin="miter"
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
            strokeWidth="2.1"
            strokeDasharray="5 3"
          />
          <circle cx="30" cy="45" r="4" fill={fill} stroke={border} strokeWidth="1.8" />
          <circle cx="20" cy="51" r="2.5" fill={fill} stroke={border} strokeWidth="1.5" />
        </>
      )}

      {shape === 'whisper' && (
        <ellipse
          cx="48"
          cy="28"
          rx="37"
          ry="18"
          fill={fill}
          stroke={border}
          strokeWidth="1.8"
          strokeDasharray="3 3"
        />
      )}

      {shape === 'wavy' && (
        <path
          d="M14,28 C10,20 18,12 27,13 C34,6 45,7 51,12 C59,6 70,9 75,16 C84,17 88,25 83,32 C85,40 76,46 67,44 C60,51 49,50 43,45 C34,50 24,47 21,40 C12,39 10,33 14,28 Z"
          fill={fill}
          stroke={border}
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      )}

      {shape === 'double_border' && (
        <>
          <rect x="6" y="7" width="84" height="42" rx="16" fill={fill} stroke={border} strokeWidth="2.2" />
          <rect x="11" y="12" width="74" height="32" rx="12" fill="none" stroke={border} strokeWidth="1.3" />
        </>
      )}

      {shape === 'dark_bubble' && (
        <>
          <ellipse cx="48" cy="25" rx="39" ry="18" fill={fill} stroke={border} strokeWidth="2.1" />
          <polygon points="35,41 44,42 32,51" fill={fill} stroke={border} strokeWidth="1.8" strokeLinejoin="round" />
        </>
      )}

      {shape === 'colored_speech' && (
        <>
          <ellipse cx="48" cy="26" rx="39" ry="18" fill={fill} stroke={border} strokeWidth="2.4" />
          <circle cx="80" cy="12" r="2.2" fill={border} />
          <circle cx="15" cy="43" r="1.8" fill={border} fillOpacity="0.6" />
        </>
      )}

      {shape === 'cloud_soft' && (
        <path
          d="M22,42 C10,42 6,33 12,26 C8,17 17,9 28,12 C34,5 48,4 56,11 C67,7 80,12 79,22 C89,25 89,37 78,41 C72,48 58,48 50,44 C41,49 28,48 22,42 Z"
          fill={fill}
          stroke={border}
          strokeWidth="2"
        />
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

      {shape === 'angular_box' && (
        <polygon
          points="16,8 88,8 88,39 80,48 8,48 8,17"
          fill={fill}
          stroke={border}
          strokeWidth="2.3"
          strokeLinejoin="miter"
        />
      )}

      {shape === 'scroll_panel' && (
        <>
          <rect x="10" y="9" width="76" height="38" rx="3" fill={fill} stroke={border} strokeWidth="2.1" />
          <rect x="5" y="6" width="6" height="44" rx="2.5" fill={border} />
          <rect x="85" y="6" width="6" height="44" rx="2.5" fill={border} />
        </>
      )}

      {shape === 'floating_black' && (
        <rect x="4" y="6" width="88" height="44" rx="4" fill="#090A0F" stroke="#262B38" strokeWidth="1.2" />
      )}

      {shape === 'floating_color' && (
        <>
          <defs>
            <linearGradient id="fcGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="55%" stopColor="#7C3AED" />
              <stop offset="100%" stopColor="#F59E0B" />
            </linearGradient>
          </defs>
          <rect x="4" y="6" width="88" height="44" rx="4" fill="url(#fcGrad)" />
        </>
      )}

      {shape === 'chapter_title' && (
        <rect x="4" y="6" width="88" height="44" rx="4" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.2" />
      )}

      {shape === 'caption' && (
        <>
          <rect x="7" y="10" width="82" height="36" rx="4" fill={fill} stroke={border} strokeWidth="1.6" strokeDasharray="3 3" />
          <line x1="18" y1="24" x2="78" y2="24" stroke={border} strokeWidth="2.2" strokeLinecap="round" />
          <line x1="24" y1="33" x2="70" y2="33" stroke={border} strokeWidth="2" strokeLinecap="round" />
        </>
      )}

      {shape === 'chat_blue' && (
        <>
          <rect x="5" y="7" width="86" height="42" rx="4" fill="#FFFFFF" stroke="#93C5FD" strokeWidth="1.3" strokeDasharray="2 2" />
          <line x1="12" y1="18" x2="66" y2="18" stroke="#60A5FA" strokeWidth="2.2" strokeLinecap="round" />
          <line x1="18" y1="28" x2="80" y2="28" stroke="#3B82F6" strokeWidth="2" strokeLinecap="round" />
          <line x1="18" y1="38" x2="60" y2="38" stroke="#93C5FD" strokeWidth="2" strokeLinecap="round" />
        </>
      )}

      {shape === 'phone_message' && (
        <>
          <rect x="10" y="10" width="76" height="34" rx="11" fill={fill} stroke={border} strokeWidth="1.8" />
          <polygon points="74,40 84,42 84,49" fill={fill} stroke={border} strokeWidth="1.5" strokeLinejoin="round" />
        </>
      )}

      {shape === 'radio_box' && (
        <>
          <rect x="8" y="8" width="80" height="36" rx="2" fill={fill} stroke={border} strokeWidth="2.2" />
          <polyline points="24,44 30,49 26,51 35,54" fill="none" stroke={border} strokeWidth="2" strokeLinejoin="round" />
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

      {shape === 'system_quest' && (
        <>
          <rect x="6" y="6" width="84" height="44" rx="3" fill={fill} stroke={border} strokeWidth="2.2" />
          <rect x="11" y="11" width="74" height="9" rx="1" fill={border} fillOpacity="0.25" />
          <rect x="12" y="38" width="32" height="6" rx="1" fill={border} fillOpacity="0.35" />
          <rect x="52" y="38" width="32" height="6" rx="1" fill={border} fillOpacity="0.2" />
        </>
      )}

      {shape === 'system_alert' && (
        <>
          <rect x="6" y="7" width="84" height="42" rx="3" fill={fill} stroke={border} strokeWidth="2.5" />
          <polygon points="16,12 22,22 10,22" fill={border} />
          <line x1="26" y1="17" x2="82" y2="17" stroke={border} strokeOpacity="0.6" strokeWidth="1.4" />
        </>
      )}

      {shape === 'system_reward' && (
        <>
          <rect x="6" y="7" width="84" height="42" rx="4" fill={fill} stroke={border} strokeWidth="2.5" />
          <rect x="10" y="11" width="76" height="34" rx="2" fill="none" stroke={border} strokeOpacity="0.55" strokeWidth="1.1" />
          <circle cx="15" cy="16" r="1.8" fill={border} />
          <circle cx="81" cy="16" r="1.8" fill={border} />
        </>
      )}

      {showTextSample && !hideSample && (
        <text
          x="48"
          y={
            shape === 'system' || shape === 'system_alert' || shape === 'system_quest'
              ? '33'
              : shape === 'thought'
                ? '28'
                : '31'
          }
          textAnchor="middle"
          fontSize={sampleText.length >= 7 ? '9.5' : '10.5'}
          fontWeight="800"
          fill={
            shape === 'floating_black' || shape === 'floating_color'
              ? '#FFFFFF'
              : shape === 'chapter_title'
                ? '#0F172A'
                : textColor
          }
          fontFamily="system-ui, sans-serif"
          style={
            shape === 'floating_color'
              ? { paintOrder: 'stroke', stroke: '#0F172A', strokeWidth: 2.5 }
              : undefined
          }
        >
          {sampleText}
        </text>
      )}
    </svg>
  );
};
