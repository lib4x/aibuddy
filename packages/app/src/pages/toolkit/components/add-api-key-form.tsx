import { useState } from "react";
import { AlertCircle, CheckCircle, Loader2, Save, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { providerMetaMap, type ApiKeyInput, type ProviderMeta } from "@zapvol/common";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useValidateApiKey } from "@/hooks/queries/use-api-key";

interface AddApiKeyFormProps {
  /** Provider id this form configures. Parent should pass `key={provider}` so state resets on switch. */
  provider: string;
  onSubmit: (input: ApiKeyInput) => Promise<void>;
  isSubmitting: boolean;
}

export function AddApiKeyForm({ provider, onSubmit, isSubmitting }: AddApiKeyFormProps) {
  const { t } = useTranslation("toolkit");
  const meta = providerMetaMap[provider];
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState(meta?.defaultBaseUrl ?? "");
  const [validated, setValidated] = useState(false);

  const validateMutation = useValidateApiKey();

  const canValidate = apiKey.trim().length > 0;
  const canSave = canValidate && validated;

  const handleKeyChange = (value: string) => {
    setApiKey(value);
    setValidated(false);
    validateMutation.reset();
  };

  const handleBaseUrlChange = (value: string) => {
    setBaseUrl(value);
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
    await onSubmit({
      provider,
      apiKey: apiKey.trim(),
      baseUrl: baseUrl.trim() || undefined,
    });
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1.5">
        <Label className="text-sm font-medium">{t("apiKeyForm.apiKeyLabel")}</Label>
        <div className="relative">
          <Input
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

      <div className="space-y-1.5">
        <Label className="text-sm font-medium">{t("apiKeyForm.baseUrlLabel")}</Label>
        <Input
          placeholder={meta?.defaultBaseUrl ?? "https://api.example.com/v1"}
          value={baseUrl}
          onChange={(e) => handleBaseUrlChange(e.target.value)}
        />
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

      <div className="flex items-center justify-end gap-2 pt-2">
        {!validated ? (
          <Button
            disabled={!canValidate || validateMutation.isPending}
            onClick={handleValidate}
            className="min-w-[120px]"
          >
            {validateMutation.isPending ? (
              <>
                <Loader2 className="mr-1.5 size-4 animate-spin" />
                {t("apiKeyForm.validating")}
              </>
            ) : (
              <>
                <ShieldCheck className="mr-1.5 size-4" />
                {t("apiKeyForm.validateKey")}
              </>
            )}
          </Button>
        ) : (
          <Button disabled={!canSave || isSubmitting} onClick={handleSubmit} className="min-w-[120px]">
            {isSubmitting ? (
              <>
                <Loader2 className="mr-1.5 size-4 animate-spin" />
                {t("apiKeyForm.saving")}
              </>
            ) : (
              <>
                <Save className="mr-1.5 size-4" />
                {t("apiKeyForm.saveKey")}
              </>
            )}
          </Button>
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
    case "xai":
      return "xai-...";
    case "moonshotai":
      return "sk-...";
    case "doubao":
      return "********-****-****-****-************";
    default:
      return fallback;
  }
}
