"use client";

import { StepFormat } from "@/components/wizard/step-format";
import { StepSource } from "@/components/wizard/step-source";
import { StepText } from "@/components/wizard/step-text";
import { DesignStep } from "@/components/wizard/design-step";
import { EditorCards } from "@/components/wizard/editor-cards";
import { VideoStep } from "@/components/wizard/video-step";
import { MediaEditor } from "@/components/media-editor/media-editor";
import { useProjectsStore } from "@/stores/projects-store";
import { StepResult } from "@/components/wizard/step-result";
import { WizardStepProvider } from "@/components/wizard/wizard-step-context";
import { formatUsesCards, type ContentFormat, type WorkflowStage } from "@/types";
import wizardStyles from "@/components/wizard/wizard.module.css";
import styles from "./role-workspace.module.css";

interface RoleLegacyToolsProps {
  stage: WorkflowStage;
  format: ContentFormat;
  projectId: string;
  contentId: string;
  canOperate: boolean;
  canChangeFormat: boolean;
}

export function RoleLegacyTools({
  stage,
  format,
  projectId,
  contentId,
  canOperate,
  canChangeFormat,
}: RoleLegacyToolsProps) {
  const content = useProjectsStore((s) => s.getContentUnit(contentId));
  const updateContentUnit = useProjectsStore((s) => s.updateContentUnit);
  const readOnly = !canOperate;
  const showCards =
    formatUsesCards(format) || format === "text" || format === "video_meme";
  const copywriterCards = formatUsesCards(format) || format === "text";

  return (
    <WizardStepProvider readOnly={readOnly} canEdit={canOperate}>
      <div className={`${wizardStyles.wizard} ${styles.legacyTools}`}>
        {stage === "copywriter" && canChangeFormat && <StepFormat />}
        {stage === "copywriter" && <StepSource />}
        {stage === "copywriter" && <StepText hideSource />}
        {stage === "copywriter" && copywriterCards && <EditorCards />}

        {stage === "designer" && showCards && <DesignStep />}

        {stage === "video_editor" && content && (
          <>
            {canOperate && <VideoStep key={contentId} />}
            <section aria-labelledby="montage-heading">
              <h3 id="montage-heading" className={wizardStyles.sectionTitle}>Монтаж</h3>
              <MediaEditor
                key={contentId}
                contentId={contentId}
                saved={content.mediaEditor}
                canEdit={canOperate}
                seedImageUrls={[
                  ...content.extractedImages,
                  ...content.cards
                    .map((card) => card.imageUrl)
                    .filter((url): url is string => Boolean(url)),
                ]}
                onSave={(document) =>
                  updateContentUnit(contentId, { mediaEditor: document })
                }
              />
            </section>
          </>
        )}
        {stage === "video_editor" && !content && (
          <p className={wizardStyles.sectionHint}>Нет задачи для монтажа.</p>
        )}

        {stage === "project_manager" && (
          <StepResult projectId={projectId} contentId={contentId} />
        )}
      </div>
    </WizardStepProvider>
  );
}
