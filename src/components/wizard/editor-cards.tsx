"use client";

import { useRef, useState } from "react";
import { LinkSimple, Sparkle, Trash, UploadSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useWizardStepDisabled } from "@/components/wizard/wizard-step-context";
import {
  getMockCards,
  getMockCardsRegenerated,
  getMockExtractionData,
} from "@/lib/mock-wizard-data";
import { extractedPagePhotoUrls } from "@/lib/workspace-generation";
import { generateId, simulateTask } from "@/lib/simulate-generation";
import { useAuthStore } from "@/stores/auth-store";
import { useProjectsStore } from "@/stores/projects-store";
import { useWizardStore } from "@/stores/content-wizard-store";
import {
  MAX_CARDS_COUNT,
  TITLE_MAX_LENGTH,
  type Card,
} from "@/types";
import styles from "./wizard.module.css";
import editorStyles from "./editor-cards.module.css";

function readImageFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function EditorCards() {
  const disabled = useWizardStepDisabled();
  const currentUser = useAuthStore((s) => s.currentUser);
  const addActionLog = useProjectsStore((s) => s.addActionLog);
  const updateContentUnit = useProjectsStore((s) => s.updateContentUnit);
  const getProject = useProjectsStore((s) => s.getProject);

  const cards = useWizardStore((s) => s.cards);
  const format = useWizardStore((s) => s.format);
  const cardsCount = useWizardStore((s) => s.cardsCount);
  const postText = useWizardStore((s) => s.postText);
  const extractedText = useWizardStore((s) => s.extractedText);
  const extractedTitle = useWizardStore((s) => s.extractedTitle);
  const isGenerating = useWizardStore((s) => s.isGeneratingCardPhrases);
  const contentId = useWizardStore((s) => s.contentId);
  const projectId = useWizardStore((s) => s.projectId);
  const setField = useWizardStore((s) => s.setField);

  const project = projectId ? getProject(projectId) : undefined;
  const copyright = project?.defaultCopyright ?? "Источник";
  const hasMaterial = Boolean(postText.trim() || extractedText.trim() || extractedTitle.trim());

  const persist = (next: Card[]) => {
    setField("cards", next);
    if (contentId) updateContentUnit(contentId, { cards: next });
  };

  const fileRef = useRef<HTMLInputElement>(null);
  const fileCardId = useRef<string | null>(null);
  const [linkCardId, setLinkCardId] = useState<string | null>(null);
  const [linkValue, setLinkValue] = useState("");
  const [linkKind, setLinkKind] = useState<"page" | "photo">("photo");
  const [linkBusy, setLinkBusy] = useState(false);

  const generate = async (count: number, extra = "") => {
    if (disabled || isGenerating) return;
    setField("isGeneratingCardPhrases", true);
    await simulateTask(() => undefined, ["queued", "in_progress"], 700);
    const source = extra.trim()
      ? getMockCardsRegenerated(format, copyright, extra)
      : getMockCards(format, copyright);
    const next = Array.from({ length: Math.min(MAX_CARDS_COUNT, Math.max(1, count)) }, (_, index) => {
      const card = source[index % source.length];
      return {
        ...card,
        id: generateId("card"),
        headlineOnImage: true,
      };
    });
    persist(next);
    setField("selectedCardId", next[0]?.id ?? null);
    setField("cardsPhase", "edit");
    setField("isGeneratingCardPhrases", false);
    if (contentId && currentUser) {
      addActionLog(
        contentId,
        extra.trim() ? "Перегенерация заголовков для карточек" : "Генерация заголовков для карточек",
        currentUser.name
      );
    }
  };

  const patchCard = (id: string, patch: Partial<Card>) => {
    persist(cards.map((card) => (card.id === id ? { ...card, ...patch } : card)));
  };

  const persistPhotos = (images: string[]) => {
    setField("extractedImages", images);
    if (contentId) updateContentUnit(contentId, { extractedImages: images });
  };

  const appendPhotos = (urls: string[]) => {
    const extra = urls.filter(Boolean);
    if (extra.length === 0) return;
    const current = useWizardStore.getState().extractedImages;
    persistPhotos([...current, ...extra.filter((item) => !current.includes(item))]);
  };

  const closeCardLink = () => {
    setLinkCardId(null);
    setLinkValue("");
    setLinkKind("photo");
    setLinkBusy(false);
  };

  const openCardLink = (id: string) => {
    const current = cards.find((card) => card.id === id)?.imageUrl ?? "";
    setLinkCardId(id);
    setLinkKind("photo");
    setLinkValue(/^https?:\/\//i.test(current) ? current : "");
  };

  const confirmCardLink = async () => {
    const url = linkValue.trim();
    if (!linkCardId || !/^https?:\/\//i.test(url) || linkBusy) return;
    if (linkKind === "page") {
      setLinkBusy(true);
      await simulateTask(() => undefined, ["queued", "in_progress"], 500);
      const mock = getMockExtractionData(format);
      const seeds =
        mock.images.length > 0 ? mock.images : ["img-a", "img-b", "img-c", "img-d"];
      const pulled = extractedPagePhotoUrls(seeds, contentId || url, format);
      appendPhotos(pulled);
      setField("sourceUrl", url);
      setField("sourceType", "url");
      setField("extractedTitle", mock.title);
      setField("extractedText", mock.text);
      if (contentId) {
        updateContentUnit(contentId, {
          sourceUrl: url,
          sourceType: "url",
          extractedTitle: mock.title,
          extractedText: mock.text,
        });
      }
      closeCardLink();
      return;
    }
    patchCard(linkCardId, { imageUrl: url, status: "ready" });
    appendPhotos([url]);
    closeCardLink();
  };

  const openCardFile = (id: string) => {
    fileCardId.current = id;
    if (fileRef.current) {
      fileRef.current.value = "";
      fileRef.current.multiple = true;
    }
    fileRef.current?.click();
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= cards.length) return;
    const next = [...cards];
    [next[index], next[target]] = [next[target], next[index]];
    persist(next);
  };

  return (
    <section className={editorStyles.block} aria-label="Карточки">
      <h2 className={editorStyles.heading}>Заголовки карточек</h2>
      <p className={editorStyles.subtitle}>
        Сгенерируйте короткие заголовки, поправьте текст, уберите лишние или
        добавьте свои. Чтобы сгенерировать заголовки, нужен текст поста или
        источник.
      </p>

      <div className={styles.fields}>
        <div className={editorStyles.countField}>
          <label className={styles.fieldLabel} htmlFor="copywriter-cards-count">
            Сколько карточек
          </label>
          <div className={editorStyles.countRow}>
            <input
              id="copywriter-cards-count"
              className={`${styles.sourceInput} ${editorStyles.countInput}`}
              type="number"
              min={1}
              max={MAX_CARDS_COUNT}
              value={cardsCount}
              disabled={disabled || isGenerating}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (!Number.isFinite(next)) return;
                const count = Math.min(MAX_CARDS_COUNT, Math.max(1, Math.trunc(next)));
                setField("cardsCount", count);
                if (contentId) updateContentUnit(contentId, { cardsCount: count });
              }}
            />
            {cards.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                className={editorStyles.countAction}
                disabled={disabled || cards.length >= MAX_CARDS_COUNT}
                onClick={() => {
                  const card: Card = {
                    id: generateId("card"),
                    shortText: "Новая карточка",
                    copyright,
                    status: "needs_edit",
                    headlineOnImage: true,
                  };
                  persist([...cards, card]);
                }}
              >
                Добавить карточку
              </Button>
            )}
            <Button
              type="button"
              variant="primary"
              className={editorStyles.countAction}
              disabled={disabled || isGenerating || !hasMaterial}
              onClick={() => generate(cardsCount)}
            >
              <Sparkle size={16} weight="fill" aria-hidden />
              {isGenerating
                ? "Генерация…"
                : cards.length > 0
                  ? "Сгенерировать заново"
                  : "Сгенерировать заголовки"}
            </Button>
          </div>
        </div>
      </div>

      {cards.length > 0 && (
        <>
          <ul
            className={`${editorStyles.phraseList} ${
              isGenerating ? editorStyles.listBusy : ""
            }`}
          >
            {cards.map((card, index) => (
              <li key={card.id} className={`${editorStyles.phraseRow} ${editorStyles.phraseRowStack}`}>
                <span className={editorStyles.labelHeadline}>Текст</span>
                <span className={editorStyles.labelPhoto}>Изображения</span>
                <span className={editorStyles.phraseIndex}>#{index + 1}</span>
                <label className={`${editorStyles.inputWrap} ${editorStyles.headlineField}`}>
                  <span className={editorStyles.srOnly}>Текст</span>
                  <input
                    className={editorStyles.input}
                    value={card.shortText}
                    placeholder="До 8 слов для карточки"
                    maxLength={TITLE_MAX_LENGTH}
                    disabled={disabled}
                    onChange={(event) =>
                      patchCard(card.id, { shortText: event.target.value })
                    }
                  />
                </label>
                <div className={editorStyles.photoActions}>
                  <div className={editorStyles.photoActionRow}>
                    <button
                      type="button"
                      className={editorStyles.photoAction}
                      disabled={disabled}
                      onClick={() => openCardLink(card.id)}
                    >
                      <LinkSimple size={16} weight="regular" aria-hidden />
                      Добавить по ссылке
                    </button>
                    <button
                      type="button"
                      className={editorStyles.photoAction}
                      disabled={disabled}
                      onClick={() => openCardFile(card.id)}
                    >
                      <UploadSimple size={16} weight="regular" aria-hidden />
                      Загрузить с компьютера
                    </button>
                  </div>
                  {card.imageUrl ? (
                    <span className={editorStyles.cardPhoto}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={card.imageUrl} alt="" />
                      <button
                        type="button"
                        className={editorStyles.cardPhotoDelete}
                        aria-label="Удалить фотографию"
                        disabled={disabled}
                        onClick={() =>
                          patchCard(card.id, { imageUrl: undefined, status: "needs_edit" })
                        }
                      >
                        <Trash size={14} weight="bold" />
                      </button>
                    </span>
                  ) : null}
                </div>
                <div className={editorStyles.phraseControls}>
                  <button
                    type="button"
                    className={editorStyles.iconButton}
                    aria-label="Переместить выше"
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className={editorStyles.iconButton}
                    aria-label="Переместить ниже"
                    disabled={disabled || index === cards.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className={editorStyles.iconButton}
                    aria-label="Удалить карточку"
                    disabled={disabled || cards.length === 1}
                    onClick={() => persist(cards.filter((item) => item.id !== card.id))}
                  >
                    ✕
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {isGenerating && (
            <p className={styles.progress}>
              <span className={styles.spinner} />
              Генерируем заголовки…
            </p>
          )}
        </>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className={editorStyles.fileHidden}
        onChange={(event) => {
          const files = event.target.files ? Array.from(event.target.files) : [];
          const id = fileCardId.current;
          event.target.value = "";
          fileCardId.current = null;
          if (files.length === 0) return;
          void Promise.all(files.map(readImageFile)).then((urls) => {
            appendPhotos(urls);
            if (id && urls[0]) patchCard(id, { imageUrl: urls[0], status: "ready" });
          });
        }}
      />

      <Modal
        title={
          linkKind === "page"
            ? "Добавить по ссылке"
            : cards.find((card) => card.id === linkCardId)?.imageUrl
              ? "Заменить фото по ссылке"
              : "Добавить фото по ссылке"
        }
        open={Boolean(linkCardId)}
        onClose={closeCardLink}
        closeButton
        footer={
          <>
            <Button variant="ghost" onClick={closeCardLink}>
              Отмена
            </Button>
            <Button
              disabled={linkBusy || !/^https?:\/\//i.test(linkValue.trim())}
              onClick={() => void confirmCardLink()}
            >
              {linkBusy ? "Подставляем…" : "Подставить"}
            </Button>
          </>
        }
      >
        <div className={editorStyles.linkModalFields}>
          <Select
            label="Тип ссылки"
            value={linkKind}
            options={[
              { value: "page", label: "Ссылка на страницу" },
              { value: "photo", label: "Ссылка на фото" },
            ]}
            onChange={(event) =>
              setLinkKind(event.target.value === "page" ? "page" : "photo")
            }
          />
          <Input
            label={
              linkKind === "page" ? "Ссылка на страницу" : "Ссылка на фото"
            }
            value={linkValue}
            placeholder="https://"
            onChange={(event) => setLinkValue(event.target.value)}
          />
        </div>
      </Modal>
    </section>
  );
}
