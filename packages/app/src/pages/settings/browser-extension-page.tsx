import { useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useBrowserExtensionPairing } from "@/hooks/queries/use-browser-extension";

import { SettingsSection } from "./settings-ui";

export function BrowserExtensionPage() {
  const { t } = useTranslation("settings");
  const { data, isLoading, error } = useBrowserExtensionPairing();

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Settings"), href: "/settings" },
              { label: t("sidebar.browserExtension", "Browser Extension") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl space-y-4">
            {error ? (
              <div className="border-destructive/30 bg-destructive/10 text-destructive rounded-lg border p-3 text-sm">
                {error instanceof Error ? error.message : String(error)}
              </div>
            ) : isLoading || !data ? (
              <div className="text-muted-foreground text-sm">{t("browserExtension.loading", "Loading…")}</div>
            ) : (
              <>
                <SettingsSection
                  title={t("browserExtension.title", "Browser Extension")}
                  description={t(
                    "browserExtension.description",
                    "Pair the Aibuddy Browser Extension so the agent can act inside your already-logged-in browser, under a per-domain, time-scoped session.",
                  )}
                >
                  <div className="space-y-5">
                    <PairingField
                      label={t("browserExtension.serverUrl", "Server URL")}
                      hint={t(
                        "browserExtension.serverUrlHint",
                        "Paste into the extension's Options → Connection → Server URL.",
                      )}
                      value={data.serverUrl}
                    />
                    <SecretField
                      label={t("browserExtension.pairingToken", "Pairing token")}
                      hint={t(
                        "browserExtension.pairingTokenHint",
                        "Paste into the extension's Options → Connection → Pairing token. Do not share — it grants agent access to your logged-in browser.",
                      )}
                      value={data.token}
                    />
                  </div>
                </SettingsSection>

                <SettingsSection title={t("browserExtension.howTo", "How to pair")}>
                  <ol className="text-muted-foreground list-decimal space-y-1.5 pl-5 text-sm">
                    <li>{t("browserExtension.step1", "Install the Aibuddy Browser Extension in Chrome.")}</li>
                    <li>{t("browserExtension.step2", "Open the extension's Options page.")}</li>
                    <li>
                      {t(
                        "browserExtension.step3",
                        "Paste the Server URL and Pairing token above into the matching fields, then Save.",
                      )}
                    </li>
                    <li>{t("browserExtension.step4", "The popup should switch to Connected within a second.")}</li>
                  </ol>
                </SettingsSection>
              </>
            )}
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}

function PairingField({ label, hint, value }: { label: string; hint: string; value: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Label className="text-sm font-medium">{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" />
        <CopyButton value={value} />
      </div>
      <p className="text-muted-foreground text-xs">{hint}</p>
    </div>
  );
}

function SecretField({ label, hint, value }: { label: string; hint: string; value: string }) {
  const [revealed, setRevealed] = useState(false);
  const masked = `${value.slice(0, 18)}${"•".repeat(Math.max(0, value.length - 18))}`;
  return (
    <div className="flex flex-col gap-2">
      <Label className="text-sm font-medium">{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={revealed ? value : masked} className="font-mono text-xs" />
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => setRevealed((v) => !v)}
          aria-label={revealed ? "Hide" : "Reveal"}
        >
          {revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </Button>
        <CopyButton value={value} />
      </div>
      <p className="text-muted-foreground text-xs">{hint}</p>
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      aria-label="Copy"
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
    </Button>
  );
}
