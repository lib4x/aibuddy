import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      callback(token: string): void;
      "expired-callback"(): void;
      "error-callback"(): void;
      "timeout-callback"(): void;
    },
  ): string;
  remove(id: string): void;
}

let scriptPromise: Promise<TurnstileApi> | undefined;
function loadTurnstile(): Promise<TurnstileApi> {
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    const timer = setTimeout(() => fail(), 20_000);
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("Turnstile failed to load"));
    };
    script.onerror = fail;
    script.onload = () => {
      clearTimeout(timer);
      const api = (window as Window & { turnstile?: TurnstileApi }).turnstile;
      if (api) resolve(api);
      else fail();
    };
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    scriptPromise = undefined;
    throw error;
  });
  return scriptPromise;
}

export function TurnstileWidget({
  siteKey,
  configError,
  onToken,
  onRetry,
}: {
  siteKey?: string | null;
  configError: boolean;
  onToken(token: string | undefined): void;
  onRetry(): void;
}) {
  const { t } = useTranslation("auth");
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!siteKey || !container.current) return;
    let disposed = false;
    let widgetId: string | undefined;
    let api: TurnstileApi | undefined;
    const invalidate = () => {
      if (!disposed) onToken(undefined);
    };
    void loadTurnstile()
      .then((loaded) => {
        if (disposed || !container.current) return;
        api = loaded;
        widgetId = api.render(container.current, {
          sitekey: siteKey,
          callback: (value) => {
            if (!disposed) {
              setFailed(false);
              onToken(value);
            }
          },
          "expired-callback": invalidate,
          "timeout-callback": () => {
            invalidate();
            setFailed(true);
          },
          "error-callback": () => {
            invalidate();
            setFailed(true);
          },
        });
      })
      .catch(() => {
        if (!disposed) {
          invalidate();
          setFailed(true);
        }
      });
    return () => {
      disposed = true;
      if (widgetId !== undefined) api?.remove(widgetId);
    };
  }, [siteKey, onToken]);

  if (siteKey === null && !configError) return null;
  return (
    <div className="space-y-2" aria-live="polite">
      <div ref={container} className="flex justify-center" />
      {failed || configError ? (
        <p className="text-destructive text-sm">
          {t("securityFailed")}{" "}
          <button type="button" className="underline" onClick={onRetry}>
            {t("securityRetry")}
          </button>
        </p>
      ) : !siteKey ? (
        <p className="text-muted-foreground text-sm">{t("securityLoading")}</p>
      ) : null}
    </div>
  );
}
