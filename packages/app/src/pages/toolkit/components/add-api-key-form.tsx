import { useId, useState } from "react";
import { AlertCircle, CheckCircle, Save, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { providerMetaMap, type ApiKeyInput, type ProviderMeta } from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { useValidateApiKey } from "@/hooks/queries/use-api-key";

interface AddApiKeyFormProps {
  /** Provider id this form configures. Parent should pass `key={provider}` so state resets on switch. */
  provider: string;
  initialBaseUrl?: string;
  description?: string;
  onCancel: () => void;
  onSubmit: (input: ApiKeyInput) => Promise<void>;
  isSubmitting: boolean;
}

export function AddApiKeyForm({
  provider,
  initialBaseUrl,
  description,
  onCancel,
  onSubmit,
  isSubmitting,
}: AddApiKeyFormProps) {
  const { t } = useTranslation("toolkit");
  const meta = providerMetaMap[provider];
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl ?? meta?.defaultBaseUrl ?? "");
  const [validated, setValidated] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const fieldId = useId();

  const validateMutation = useValidateApiKey();

  const canValidate = apiKey.trim().length > 0;
  const canSave = canValidate && validated;

  const handleKeyChange = (value: string) => {
    setApiKey(value);
    setSaveError(null);
    setValidated(false);
    validateMutation.reset();
  };

  const handleBaseUrlChange = (value: string) => {
    setBaseUrl(value);
    setSaveError(null);
    setValidated(false);
    validateMutation.reset();
  };

  const handleValidate = () => {
    if (!canValidate) return;
    validateMutation.mutate(
      {
        provider,
        apiKey: apiKey.trim(),
        baseUrl: baseUrl.trim() || undefined,
      },
      {
        onSuccess: (data) => {
          if (data.valid) setValidated(true);
        },
      },
    );
  };

  const handleSubmit = async () => {
    if (!canSave) return;
    setSaveError(null);
    try {
      await onSubmit({ provider, apiKey: apiKey.trim(), baseUrl: baseUrl.trim() || undefined });
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t("apiKeyForm.validationFailed"));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pb-3">
        {description && <p className="text-muted-foreground text-sm">{description}</p>}
        <div className="space-y-1.5">
          <Label htmlFor={`${fieldId}-url`} className="text-sm font-medium">
            {t("apiKeyForm.baseUrlLabel")}
          </Label>
          <Input
            id={`${fieldId}-url`}
            disabled={isSubmitting || validateMutation.isPending}
            placeholder={meta?.defaultBaseUrl ?? "https://api.example.com/v1"}
            value={baseUrl}
            onChange={(e) => handleBaseUrlChange(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${fieldId}-key`} className="text-sm font-medium">
            {t("apiKeyForm.apiKeyLabel")}
          </Label>
          <div className="relative">
            <Input
              id={`${fieldId}-key`}
              disabled={isSubmitting || validateMutation.isPending}
              type="password"
              placeholder={getKeyPlaceholder(meta, t("apiKeyForm.enterApiKey"))}
              value={apiKey}
              onChange={(e) => handleKeyChange(e.target.value)}
              autoComplete="off"
              className="pr-10"
            />
            {validated && (
              <div className="absolute top-1/2 right-3 -translate-y-1/2">
                <CheckCircle className="size-4 text-green-500" />
              </div>
            )}
          </div>
        </div>

        {validateMutation.data && !validateMutation.data.valid && (
          <div className="bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">{t("apiKeyForm.validationFailed")}</p>
              <p className="mt-0.5 text-xs opacity-80">{validateMutation.data.error}</p>
            </div>
          </div>
        )}

        {validated && (
          <div className="flex items-center gap-2 rounded-lg bg-green-500/10 px-3 py-2.5 text-sm text-green-600 dark:text-green-400">
            <CheckCircle className="size-4 shrink-0" />
            {t("apiKeyForm.keyValidated")}
          </div>
        )}

        {(saveError || validateMutation.error) && (
          <p role="alert" className="text-destructive text-sm">
            {saveError || validateMutation.error?.message}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 border-t pt-3">
        <Button variant="outline" disabled={isSubmitting} onClick={onCancel}>
          {t("apiKeys.cancel")}
        </Button>
        {!validated ? (
          <SaveButton
            disabled={!canValidate}
            pending={validateMutation.isPending}
            onClick={handleValidate}
            icon={ShieldCheck}
            label={t("apiKeyForm.validateKey")}
            savingLabel={t("apiKeyForm.validating")}
          />
        ) : (
          <SaveButton
            disabled={!canSave}
            pending={isSubmitting}
            onClick={() => void handleSubmit()}
            icon={Save}
            label={t("apiKeyForm.saveKey")}
            savingLabel={t("apiKeyForm.saving")}
          />
        )}
      </div>
    </div>
  );
}

function getKeyPlaceholder(provider?: ProviderMeta, fallback = "Enter your API key"): string {
  if (!provider) return fallback;
  switch (provider.id) {
    case "ai-gateway":
      return "vck_...";
    case "anthropic":
      return "sk-ant-...";
    case "openai":
      return "sk-...";
    case "qwen":
      return "sk-...";
    default:
      return fallback;
  }
}
