import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { FieldInput } from "@/components/ui/field-input";
import type { CreateUserModelInput } from "@/contracts/model.contract";

interface AddModelFormProps {
  provider: string;
  onSubmit: (input: CreateUserModelInput) => Promise<void>;
  isSubmitting: boolean;
}

export function AddModelForm({ provider, onSubmit, isSubmitting }: AddModelFormProps) {
  const { t } = useTranslation("toolkit");
  const [modelId, setModelId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [contextWindow, setContextWindow] = useState(128000);
  const [maxOutput, setMaxOutput] = useState(4096);
  const [inputPrice, setInputPrice] = useState(0);
  const [outputPrice, setOutputPrice] = useState(0);

  const canSubmit = modelId.trim() && displayName.trim();

  const handleSubmit = async () => {
    if (!canSubmit) return;
    await onSubmit({
      provider,
      modelId: modelId.trim(),
      displayName: displayName.trim(),
      contextWindow,
      maxOutput,
      inputPrice,
      outputPrice,
    });
  };

  return (
    <div className="space-y-4 pt-2">
      <div className="grid grid-cols-2 gap-4">
        <FieldInput
          label={t("addModel.modelId")}
          description={t("addModel.modelIdHint")}
          placeholder={t("addModel.modelIdPlaceholder")}
          value={modelId}
          onChange={(e) => {
            setModelId(e.target.value);
            if (!displayName || displayName === autoDisplayName(modelId)) {
              setDisplayName(autoDisplayName(e.target.value));
            }
          }}
        />
        <FieldInput
          label={t("addModel.displayName")}
          placeholder={t("addModel.displayNamePlaceholder")}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <FieldInput
          label={t("addModel.contextWindow")}
          description={t("addModel.maxInputTokens")}
          type="number"
          min={1}
          value={contextWindow}
          onChange={(e) => setContextWindow(Number(e.target.value) || 128000)}
        />
        <FieldInput
          label={t("addModel.maxOutput")}
          description={t("addModel.maxOutputTokens")}
          type="number"
          min={1}
          value={maxOutput}
          onChange={(e) => setMaxOutput(Number(e.target.value) || 4096)}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <FieldInput
          label={t("addModel.inputPrice")}
          description={t("addModel.usdPerMillion")}
          type="number"
          min={0}
          step={0.01}
          value={inputPrice}
          onChange={(e) => setInputPrice(Number(e.target.value) || 0)}
        />
        <FieldInput
          label={t("addModel.outputPrice")}
          description={t("addModel.usdPerMillion")}
          type="number"
          min={0}
          step={0.01}
          value={outputPrice}
          onChange={(e) => setOutputPrice(Number(e.target.value) || 0)}
        />
      </div>

      <div className="flex justify-end pt-2">
        <Button size="sm" disabled={!canSubmit || isSubmitting} onClick={handleSubmit}>
          {isSubmitting && <Loader2 className="mr-1 size-4 animate-spin" />}
          {t("addModel.addModel")}
        </Button>
      </div>
    </div>
  );
}

function autoDisplayName(id: string): string {
  return id
    .split(/[-_.]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
