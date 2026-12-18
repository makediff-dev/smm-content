"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Play, Sparkle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { TransitionField } from "@/components/wizard/transition-field";
import { useWizardStepDisabled } from "@/components/wizard/wizard-step-context";
import { simulateTask } from "@/lib/simulate-generation";
import { useAuthStore } from "@/stores/auth-store";
import { useMediaEditorStore } from "@/stores/media-editor-store";
import { useProjectsStore } from "@/stores/projects-store";
import { useWizardStore } from "@/stores/content-wizard-store";
import selectStyles from "@/components/ui/select.module.css";
import styles from "./video-step.module.css";

const MIN_SPEECH_RATE = 0.5;
const MAX_SPEECH_RATE = 2;

const VOICES = [
  "Aoede",
  "Charon",
  "Fenrir",
  "Kore",
  "Leda",
  "Orus",
  "Puck",
  "Zephyr",
  "Achernar",
  "Achird",
  "Algenib",
  "Algieba",
  "Alnilam",
  "Autonoe",
  "Callirrhoe",
  "Despina",
  "Enceladus",
  "Erinome",
  "Gacrux",
  "Iapetus",
  "Laomedeia",
  "Pulcherrima",
  "Rasalgethi",
  "Sadachbia",
  "Sadaltager",
  "Schedar",
  "Sulafat",
  "Umbriel",
  "Vindemiatrix",
  "Zubenelgenubi",
];

async function synthesizeNarration(text: string, voice: string, speed: number) {
  const response = await fetch("/api/narration", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, speed }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error || "Не удалось создать озвучку.");
  }
  return response.blob();
}

export function VideoStep() {
  const disabled = useWizardStepDisabled();
  const currentUser = useAuthStore((s) => s.currentUser);
  const addActionLog = useProjectsStore((s) => s.addActionLog);
  const updateContentUnit = useProjectsStore((s) => s.updateContentUnit);
  const cards = useWizardStore((s) => s.cards);
  const narrationText = useWizardStore((s) => s.narrationText);
  const voiceModel = useWizardStore((s) => s.voiceModel);
  const speechSpeed = useWizardStore((s) => s.speechSpeed);
  const videoTransition = useWizardStore((s) => s.videoTransition);
  const contentId = useWizardStore((s) => s.contentId);
  const setField = useWizardStore((s) => s.setField);
  const addNarrationAsset = useMediaEditorStore((s) => s.addNarrationAsset);
  const audioReady = useMediaEditorStore((s) =>
    s.document?.contentId === contentId &&
    s.document.assets.some((asset) => asset.source === "narration"),
  );

  const [writing, setWriting] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [audioError, setAudioError] = useState("");
  const [audioNotice, setAudioNotice] = useState("");

  const voices = useMemo(() => {
    if (voiceModel && !VOICES.includes(voiceModel)) {
      return [voiceModel, ...VOICES];
    }
    return VOICES;
  }, [voiceModel]);

  const speed = Number.isFinite(speechSpeed)
    ? Math.min(MAX_SPEECH_RATE, Math.max(MIN_SPEECH_RATE, speechSpeed))
    : 1;
  const fill =
    ((speed - MIN_SPEECH_RATE) / (MAX_SPEECH_RATE - MIN_SPEECH_RATE)) * 100;

  const persist = (patch: {
    narrationText?: string;
    voiceModel?: string;
    speechSpeed?: number;
    videoTransition?: string;
  }) => {
    if (contentId) updateContentUnit(contentId, patch);
  };

  const generateText = async () => {
    if (disabled || writing) return;
    setWriting(true);
    await simulateTask(() => undefined, ["queued", "in_progress"], 700);
    const text =
      cards.map((card) => card.shortText.trim()).filter(Boolean).join(". ") +
      (cards.length ? "." : "");
    setField("narrationText", text);
    persist({ narrationText: text });
    setWriting(false);
    if (contentId && currentUser) {
      addActionLog(contentId, "Генерация текста озвучки", currentUser.name);
    }
  };

  const listen = async () => {
    if (!voiceModel || listening) return;
    setListening(true);
    setAudioError("");
    let url: string | undefined;
    try {
      const sample = await synthesizeNarration("Так звучит выбранный голос.", voiceModel, speed);
      url = URL.createObjectURL(sample);
      const audio = new Audio(url);
      await new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error("Не удалось воспроизвести пример."));
        void audio.play().catch(reject);
      });
    } catch (error) {
      setAudioError(error instanceof Error ? error.message : "Не удалось воспроизвести пример.");
    } finally {
      if (url) URL.revokeObjectURL(url);
      setListening(false);
    }
  };

  const generateAudio = async () => {
    if (disabled || speaking || !contentId || !narrationText.trim() || !voiceModel) return;
    setSpeaking(true);
    setAudioError("");
    setAudioNotice("");
    try {
      const blob = await synthesizeNarration(narrationText.trim(), voiceModel, speed);
      const file = new File([blob], "Озвучка.wav", { type: blob.type });
      const document = await addNarrationAsset(contentId, file);
      updateContentUnit(contentId, { mediaEditor: document });
      if (currentUser) addActionLog(contentId, "Синтез озвучки", currentUser.name);
      setAudioNotice("Озвучка добавлена в «Материалы».");
    } catch (error) {
      setAudioError(error instanceof Error ? error.message : "Не удалось добавить озвучку.");
    } finally {
      setSpeaking(false);
    }
  };

  return (
    <section aria-label="Озвучка">
      <div className={styles.fields}>
        <div className={styles.voiceSection}>
          <div className={styles.voiceHead}>
            <h3 className={styles.blockTitle} id="voiceTextLabel">
              Текст для озвучки
            </h3>
            <Button
              type="button"
              variant="secondary"
              className={styles.voiceAction}
              disabled={disabled || writing}
              onClick={generateText}
            >
              <Sparkle size={16} weight="fill" aria-hidden />
              {writing ? "Пишем…" : narrationText ? "Переписать" : "Сгенерировать"}
            </Button>
          </div>
          <div className={styles.voiceCard}>
            <label className={styles.voiceCardLabel} htmlFor="voiceText">
              Текст
            </label>
            <textarea
              id="voiceText"
              className={`${styles.input} ${styles.textarea}`}
              rows={5}
              disabled={disabled || writing}
              placeholder="Напишите текст диктора или сгенерируйте его по заданию"
              value={narrationText}
              onChange={(event) => {
                setField("narrationText", event.target.value);
                persist({ narrationText: event.target.value });
              }}
              aria-labelledby="voiceTextLabel"
            />
          </div>
        </div>

        <div className={styles.voiceSection}>
          <div className={styles.voiceHead}>
            <h3 className={styles.blockTitle}>Озвучка</h3>
            <Button
              type="button"
              variant="secondary"
              className={styles.voiceAction}
              disabled={
                disabled || speaking || writing || !contentId || !narrationText.trim() || !voiceModel
              }
              title={
                voiceModel ? "Синтезировать озвучку" : "Сначала выберите голос"
              }
              onClick={generateAudio}
            >
              <Play size={16} weight="fill" aria-hidden />
              {speaking ? "Синтезируем…" : audioReady ? "Пересобрать аудио" : "Сгенерировать аудио"}
            </Button>
            {audioError && <p className={styles.hint} role="alert">{audioError}</p>}
            {audioNotice && <p className={styles.hint} role="status">{audioNotice}</p>}
          </div>

          <div className={styles.montageCard}>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="voice">
                Голос озвучки
              </label>
              <div className={styles.row}>
                <select
                  id="voice"
                  className={selectStyles.select}
                  value={voiceModel}
                  disabled={disabled}
                  onChange={(event) => {
                    setField("voiceModel", event.target.value);
                    persist({ voiceModel: event.target.value });
                  }}
                >
                  <option value="">Голос не выбран</option>
                  {voices.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={styles.ghost}
                  disabled={disabled || !voiceModel || listening}
                  title={voiceModel ? "Послушать голос" : "Сначала выберите голос"}
                  onClick={listen}
                >
                  <Play size={16} weight="fill" aria-hidden />
                  {listening ? "Звучит…" : "Послушать"}
                </button>
              </div>
              <p className={styles.hint}>
                Локальный синтез: используются аналоги выбранных голосов
              </p>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="speechRate">
                Скорость речи: {speed.toFixed(1)}x
              </label>
              <div className={styles.rangeRow}>
                <span className={styles.rangeEdge}>{MIN_SPEECH_RATE}x</span>
                <input
                  id="speechRate"
                  type="range"
                  className={styles.range}
                  style={{ "--range-fill": `${fill}%` } as CSSProperties}
                  min={MIN_SPEECH_RATE}
                  max={MAX_SPEECH_RATE}
                  step={0.1}
                  value={speed}
                  disabled={disabled}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    setField("speechSpeed", next);
                    persist({ speechSpeed: next });
                  }}
                />
                <span className={styles.rangeEdge}>{MAX_SPEECH_RATE}x</span>
              </div>
            </div>

            <TransitionField
              id="transition"
              value={videoTransition || "none"}
              disabled={disabled}
              onChange={(next) => {
                setField("videoTransition", next);
                persist({ videoTransition: next });
              }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
