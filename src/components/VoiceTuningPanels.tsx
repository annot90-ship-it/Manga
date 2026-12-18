import React, { useState } from 'react';
import { Play, RotateCcw, Square, Volume2 } from 'lucide-react';
import type { SpeakerGender } from '../utils/voiceAi';
import {
  VOICE_ROLE_META,
  VOICE_SOURCE_OPTIONS,
  type VoiceProfilesMap,
  type VoiceRoleProfile,
  type VoiceSourceId,
} from '../utils/voiceProfiles';

interface VoiceTuningPanelsProps {
  profiles: VoiceProfilesMap;
  activeTestGender: SpeakerGender | null;
  onUpdateProfile: (gender: SpeakerGender, next: VoiceRoleProfile) => void;
  onResetProfile: (gender: SpeakerGender) => void;
  onResetAll: () => void;
  onTestRole: (gender: SpeakerGender, customText?: string) => void;
  onTestAllThree: () => void;
  onStopSpeech: () => void;
}

export const VoiceTuningPanels: React.FC<VoiceTuningPanelsProps> = ({
  profiles,
  activeTestGender,
  onUpdateProfile,
  onResetProfile,
  onResetAll,
  onTestRole,
  onTestAllThree,
  onStopSpeech,
}) => {
  const [sampleTexts, setSampleTexts] = useState<Record<SpeakerGender, string>>(() => ({
    female: VOICE_ROLE_META[0].sampleText,
    male: VOICE_ROLE_META[1].sampleText,
    neutral: VOICE_ROLE_META[2].sampleText,
  }));

  const updateField = <K extends keyof VoiceRoleProfile>(
    gender: SpeakerGender,
    field: K,
    value: VoiceRoleProfile[K]
  ) => {
    onUpdateProfile(gender, {
      ...profiles[gender],
      [field]: value,
    });
  };

  return (
    <section aria-labelledby="voice-tuning-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            id="voice-tuning-heading"
            className="text-lg font-semibold tracking-tight text-white"
          >
            Единая система трёх голосов Silero v5 RU
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
            Все три роли работают на одном быстром встроенном движке; темп, высота тона, бас, мягкость и паузы настраиваются раздельно.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTestAllThree}
            className="flex items-center gap-2 rounded-lg bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors hover:bg-[#1D4ED8]"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Проверить все 3 голоса</span>
          </button>
          <button
            type="button"
            onClick={onResetAll}
            className="flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#161E2E] px-3 py-2 text-xs font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 transition-colors hover:bg-[#1E293B] hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Сбросить голоса</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {VOICE_ROLE_META.map((meta) => {
          const profile = profiles[meta.gender];
          const isPlayingThis = activeTestGender === meta.gender;

          return (
            <div
              key={meta.gender}
              className="flex flex-col justify-between rounded-xl border border-[#243044] bg-[#161E2E] p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2 border-b border-[#243044] pb-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-white">
                      {meta.title}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                      {meta.subtitle}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onResetProfile(meta.gender)}
                    title="Сбросить настройки этой роли"
                    className="rounded-md p-1.5 text-[#94A3B8] transition-colors hover:bg-[#1E293B] hover:text-white"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-3 space-y-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#94A3B8]">
                      Голосовая модель
                    </label>
                    <select
                      aria-label={`${meta.title}: голосовая модель`}
                      value={profile.source}
                      onChange={(e) =>
                        updateField(meta.gender, 'source', e.target.value as VoiceSourceId)
                      }
                      className="mt-1 w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs font-medium text-white focus:border-[#2563EB] focus:outline-none"
                    >
                      {VOICE_SOURCE_OPTIONS.filter(
                        (opt) => meta.gender === 'neutral' || opt.gender === meta.gender
                      ).map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                        <span>Скорость</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {profile.speed.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        aria-label={`${meta.title}: скорость речи`}
                        type="range"
                        min="0.75"
                        max="1.35"
                        step="0.02"
                        value={profile.speed}
                        onChange={(e) =>
                          updateField(meta.gender, 'speed', parseFloat(e.target.value))
                        }
                        className="mt-1 w-full accent-[#2563EB]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                        <span>Высота (тон)</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {profile.pitch.toFixed(2)}x
                        </span>
                      </div>
                      <input
                        aria-label={`${meta.title}: высота тона`}
                        type="range"
                        min="0.80"
                        max="1.22"
                        step="0.01"
                        value={profile.pitch}
                        onChange={(e) =>
                          updateField(meta.gender, 'pitch', parseFloat(e.target.value))
                        }
                        className="mt-1 w-full accent-[#2563EB]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                        <span>Глубина (бас)</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {profile.bassDb > 0
                            ? `+${profile.bassDb.toFixed(1)}`
                            : profile.bassDb.toFixed(1)}{' '}
                          дБ
                        </span>
                      </div>
                      <input
                        aria-label={`${meta.title}: глубина баса`}
                        type="range"
                        min="-6"
                        max="8"
                        step="0.5"
                        value={profile.bassDb}
                        onChange={(e) =>
                          updateField(meta.gender, 'bassDb', parseFloat(e.target.value))
                        }
                        className="mt-1 w-full accent-[#2563EB]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                        <span>Мягкость / верх</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {profile.airDb > 0
                            ? `+${profile.airDb.toFixed(1)}`
                            : profile.airDb.toFixed(1)}{' '}
                          дБ
                        </span>
                      </div>
                      <input
                        aria-label={`${meta.title}: мягкость верха`}
                        type="range"
                        min="-6"
                        max="6"
                        step="0.5"
                        value={profile.airDb}
                        onChange={(e) =>
                          updateField(meta.gender, 'airDb', parseFloat(e.target.value))
                        }
                        className="mt-1 w-full accent-[#2563EB]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                        <span>Живость</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {Math.round(profile.expressiveness * 100)}%
                        </span>
                      </div>
                      <input
                        aria-label={`${meta.title}: живость интонации`}
                        type="range"
                        min="0.50"
                        max="0.88"
                        step="0.02"
                        value={profile.expressiveness}
                        onChange={(e) =>
                          updateField(
                            meta.gender,
                            'expressiveness',
                            parseFloat(e.target.value)
                          )
                        }
                        className="mt-1 w-full accent-[#2563EB]"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                        <span>Акустика</span>
                        <span className="font-mono-tabular font-semibold text-white">
                          {profile.roomMixPct}%
                        </span>
                      </div>
                      <input
                        aria-label={`${meta.title}: акустика комнаты`}
                        type="range"
                        min="0"
                        max="20"
                        step="1"
                        value={profile.roomMixPct}
                        onChange={(e) =>
                          updateField(
                            meta.gender,
                            'roomMixPct',
                            parseInt(e.target.value, 10)
                          )
                        }
                        className="mt-1 w-full accent-[#2563EB]"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] text-[#CBD5E1]">
                      <span>Паузы между фразами</span>
                      <span className="font-mono-tabular font-semibold text-white">
                        {profile.pauseMs} мс
                      </span>
                    </div>
                    <input
                      aria-label={`${meta.title}: паузы между фразами`}
                      type="range"
                      min="80"
                      max="500"
                      step="10"
                      value={profile.pauseMs}
                      onChange={(e) =>
                        updateField(meta.gender, 'pauseMs', parseInt(e.target.value, 10))
                      }
                      className="mt-1 w-full accent-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              <div className="mt-3 border-t border-[#243044] pt-3">
                <input
                  type="text"
                  aria-label={`Пробный текст: ${meta.title}`}
                  value={sampleTexts[meta.gender]}
                  onChange={(e) =>
                    setSampleTexts((prev) => ({
                      ...prev,
                      [meta.gender]: e.target.value,
                    }))
                  }
                  placeholder="Введите любую фразу для проверки голоса..."
                  className="w-full rounded-lg border border-[#243044] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    isPlayingThis
                      ? onStopSpeech()
                      : onTestRole(
                          meta.gender,
                          sampleTexts[meta.gender].trim() || meta.sampleText
                        )
                  }
                  className={`mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                    isPlayingThis
                      ? 'border border-[#243044] bg-[#0B0F17] text-white hover:bg-[#1E293B]'
                      : 'border border-[#2563EB]/40 bg-[#2563EB]/15 text-[#60A5FA] hover:bg-[#2563EB]/25'
                  }`}
                >
                  {isPlayingThis ? (
                    <>
                      <Square className="h-3.5 w-3.5" />
                      <span>Остановить пробу</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Синтезировать и прослушать</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
