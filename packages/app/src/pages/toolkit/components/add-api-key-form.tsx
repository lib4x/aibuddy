import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle, Loader2, Save, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SUPPORTED_PROVIDERS, type ProviderMeta } from "@zapvol/common";
import type { ApiKeyInput } from "@zapvol/common";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useValidateApiKey } from "@/hooks/queries/use-api-key";

interface AddApiKeyFormProps {
  existingProviders: string[];
  fixedProvider?: string;
  onSubmit: (input: ApiKeyInput) => Promise<void>;
  isSubmitting: boolean;
}

export function AddApiKeyForm({ existingProviders, fixedProvider, onSubmit, isSubmitting }: AddApiKeyFormProps) {
  const { t } = useTranslation("toolkit");
  const [provider, setProvider] = useState(fixedProvider ?? "");
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [showBaseUrl, setShowBaseUrl] = useState(false);
  const [validated, setValidated] = useState(false);

  const validateMutation = useValidateApiKey();

  const selectedProvider = SUPPORTED_PROVIDERS.find((p) => p.id === provider);
  const isOpenAICompatible = selectedProvider?.compatMode === "openai-compatible";

  useEffect(() => {
    if (fixedProvider && fixedProvider !== provider) {
      setProvider(fixedProvider);
      setApiKey("");
      setBaseUrl("");
      setValidated(false);
      validateMutation.reset();

      const meta = SUPPORTED_PROVIDERS.find((p) => p.id === fixedProvider);
      if (meta?.compatMode === "openai-compatible") {
        setShowBaseUrl(true);
        setBaseUrl(meta.defaultBaseUrl ?? "");
      } else {
        setShowBaseUrl(false);
      }
    }
  }, [fixedProvider]);

  const canValidate = provider && apiKey.trim().length > 0;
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
            placeholder={getKeyPlaceholder(selectedProvider, t("apiKeyForm.enterApiKey"))}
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

      {(isOpenAICompatible || showBaseUrl) && (
        <div className="space-y-1.5">
          <Label className="text-sm font-medium">
            {t("apiKeyForm.baseUrlLabel")}
            {!isOpenAICompatible && (
              <span className="text-muted-foreground ml-1 font-normal">{t("apiKeyForm.optional")}</span>
            )}
          </Label>
          <Input
            placeholder={selectedProvider?.defaultBaseUrl || "https://api.example.com/v1"}
            value={baseUrl}
            onChange={(e) => handleBaseUrlChange(e.target.value)}
          />
        </div>
      )}

      {!isOpenAICompatible && !showBaseUrl && (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline"
          onClick={() => setShowBaseUrl(true)}
        >
          {t("apiKeyForm.customBaseUrl")}
        </button>
      )}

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
    default:
      return fallback;
  }
}
