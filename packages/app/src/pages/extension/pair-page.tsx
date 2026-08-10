import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Loader2, ShieldAlert, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { useBrowserExtensionPairing } from "@/hooks/queries/use-browser-extension";

// Narrow ambient for the Chrome extension messaging API. We don't depend on
// @types/chrome in the web app because this is the only file that needs it.
interface ChromeRuntimeApi {
  runtime: {
    sendMessage: (
      extensionId: string,
      message: unknown,
      callback: (response: { ok: boolean; error?: string } | undefined) => void,
    ) => void;
    lastError?: { message: string };
  };
}
const chromeApi = (globalThis as { chrome?: ChromeRuntimeApi }).chrome;

type PairStatus = { kind: "pairing" } | { kind: "success" } | { kind: "error"; message: string };

export function ExtensionPairPage() {
  const [params] = useSearchParams();
  const extensionId = params.get("ext")?.trim() ?? "";
  const { data, isLoading, error } = useBrowserExtensionPairing();
  const [status, setStatus] = useState<PairStatus>({ kind: "pairing" });
  const attemptedRef = useRef(false);

  const attempt = useCallback(
    (pairingData: { token: string; serverUrl: string }) => {
      if (!chromeApi?.runtime?.sendMessage) {
        setStatus({
          kind: "error",
          message:
            "chrome.runtime.sendMessage is unavailable. Use a Chromium browser with the Aibuddy Browser Extension installed.",
        });
        return;
      }
      setStatus({ kind: "pairing" });
      try {
        chromeApi.runtime.sendMessage(
          extensionId,
          { kind: "pair", token: pairingData.token, serverUrl: pairingData.serverUrl },
          (response) => {
            const lastError = chromeApi.runtime.lastError;
            if (lastError || !response) {
              setStatus({
                kind: "error",
                message: lastError?.message ?? "No response from the extension. Is it installed and enabled?",
              });
              return;
            }
            if (!response.ok) {
              setStatus({ kind: "error", message: response.error ?? "Extension rejected the pairing." });
              return;
            }
            setStatus({ kind: "success" });
          },
        );
      } catch (err) {
        setStatus({
          kind: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [extensionId],
  );

  // Auto-pair as soon as credentials are ready. The user already signaled intent by
  // clicking "Connect" in the popup AND by being logged-in here — a second manual
  // confirmation is just friction. Guard with a ref so retries must be user-triggered.
  useEffect(() => {
    if (attemptedRef.current) return;
    if (!extensionId || !data) return;
    attemptedRef.current = true;
    attempt(data);
  }, [extensionId, data, attempt]);

  // Auto-close after success so the user returns to the popup.
  useEffect(() => {
    if (status.kind !== "success") return;
    const t = setTimeout(() => window.close(), 1500);
    return () => clearTimeout(t);
  }, [status.kind]);

  const bodyContent = (() => {
    if (!extensionId) return <MissingExt />;
    if (error) return <ErrorBlock message={error instanceof Error ? error.message : String(error)} />;
    if (isLoading || !data) return <PendingBlock label="Fetching pairing credentials…" />;
    if (status.kind === "success") return <SuccessBlock />;
    if (status.kind === "error") {
      return (
        <>
          <ErrorBlock message={status.message} />
          <Button
            onClick={() => {
              attemptedRef.current = true; // prevents auto-retry racing with the manual one
              attempt(data);
            }}
          >
            Try again
          </Button>
        </>
      );
    }
    // status.kind === "pairing"
    return <PendingBlock label="Authorizing the extension…" />;
  })();

  return (
    <div className="bg-background flex min-h-svh items-center justify-center p-6">
      <div className="border-border/60 bg-card flex w-full max-w-md flex-col gap-5 rounded-lg border p-6 shadow-sm">
        <header className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">Connecting Aibuddy</h1>
          <p className="text-muted-foreground text-sm">
            Linking the Browser Extension to your account. You can revoke any time from the extension popup.
          </p>
        </header>
        {bodyContent}
      </div>
    </div>
  );
}

function PendingBlock({ label }: { label: string }) {
  return (
    <div className="text-muted-foreground flex items-center gap-2 text-sm">
      <Loader2 className="size-4 animate-spin" /> {label}
    </div>
  );
}

function MissingExt() {
  return (
    <div className="border-destructive/30 bg-destructive/10 flex items-start gap-2 rounded border p-3 text-sm">
      <ShieldAlert className="text-destructive size-4 shrink-0" />
      <div>
        <p className="text-destructive font-medium">Missing extension ID</p>
        <p className="text-muted-foreground">
          Open this page from the extension popup's <em>Connect</em> button so the extension ID is passed in the URL.
        </p>
      </div>
    </div>
  );
}

function SuccessBlock() {
  return (
    <div className="flex items-start gap-2 rounded border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm">
      <Check className="size-4 shrink-0 text-emerald-600" />
      <div>
        <p className="font-medium text-emerald-700">Connected</p>
        <p className="text-muted-foreground">
          The extension is now linked. This tab will close shortly — return to the popup to trust sites.
        </p>
      </div>
    </div>
  );
}

function ErrorBlock({ message }: { message: string }) {
  return (
    <div className="border-destructive/30 bg-destructive/10 flex items-start gap-2 rounded border p-3 text-sm">
      <X className="text-destructive size-4 shrink-0" />
      <div>
        <p className="text-destructive font-medium">Pairing failed</p>
        <p className="text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}
