import { useTranslation } from "react-i18next";

import brainstormIllustration from "@/assets/illustrations/brainstorm-aibuddy.png";

import { useChatContext } from "../chat-context";

/**
 * Inline onboarding for a direct message with no history yet. The copy nudges
 * the operator to just describe a task — the conversation surface is where work
 * gets picked up. No agent name and no avatar: the chat header already carries
 * that identity, so the guidance stays direct.
 */
export function DirectEmptyState() {
  const { t } = useTranslation("chat");
  const { conversation } = useChatContext();

  if (!conversation) return null;

  return (
    <div className="mx-auto flex w-full flex-col items-center gap-5 px-4 py-16 text-center">
      {/* Same fixed box as the channel empty state — keeps the illustration size
          identical across conversation types so switching doesn't flicker. */}
      <img
        src={brainstormIllustration}
        alt=""
        aria-hidden
        draggable={false}
        className="aspect-[8/5] w-full max-w-lg object-contain dark:invert"
      />

      <p className="text-muted-foreground max-w-md text-sm leading-relaxed">{t("direct.emptyHint")}</p>
    </div>
  );
}
