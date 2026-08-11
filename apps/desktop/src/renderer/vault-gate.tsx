import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Loader2, Lock, Minus, ShieldCheck, X } from "lucide-react";

// Desktop-local unlock gate. Nothing in the app (DB, IPC handlers, loopback
// API) exists until the vault is unlocked, so this renders BEFORE the app tree
// and blocks it entirely until `vault:setup` / `vault:unlock` succeeds.
//
// Strings are local (bilingual by navigator.language) — the gate lives outside
// the app's i18n provider, mirroring the BUA extension's local-strings pattern.

type VaultStatus = "uninitialized" | "locked";
type GateState = "loading" | VaultStatus | "unlocked";

interface VaultResult {
  ok: boolean;
  error?: "too_short" | "wrong_passcode" | "already_unlocked";
}

const zh = navigator.language.toLowerCase().startsWith("zh");
const S = {
  setupTitle: zh ? "设置访问密码" : "Set an access passcode",
  setupHint: zh
    ? "此密码用于加密本机数据库,数据不会离开这台电脑。请牢记——无法找回。"
    : "This passcode encrypts your local database. Data never leaves this machine. It cannot be recovered if lost.",
  unlockTitle: zh ? "解锁 Aibuddy" : "Unlock Aibuddy",
  unlockHint: zh ? "输入访问密码以解密本机数据。" : "Enter your passcode to decrypt local data.",
  passcode: zh ? "访问密码" : "Passcode",
  confirm: zh ? "确认密码" : "Confirm passcode",
  create: zh ? "创建并进入" : "Create & continue",
  unlock: zh ? "解锁" : "Unlock",
  tooShort: zh ? "密码至少 6 位。" : "Passcode must be at least 6 characters.",
  mismatch: zh ? "两次输入的密码不一致。" : "Passcodes do not match.",
  wrong: zh ? "密码错误,请重试。" : "Wrong passcode. Try again.",
  failed: zh ? "操作失败,请重试。" : "Something went wrong. Try again.",
};

const dragBar: CSSProperties = { WebkitAppRegion: "drag" } as CSSProperties;
const noDrag: CSSProperties = { WebkitAppRegion: "no-drag" } as CSSProperties;

function TitleBar() {
  return (
    <div style={dragBar} className="flex h-10 items-center justify-end px-2">
      <button
        style={noDrag}
        onClick={() => void window.electron.invoke("window:minimize")}
        className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        aria-label="Minimize"
      >
        <Minus className="size-4" />
      </button>
      <button
        style={noDrag}
        onClick={() => void window.electron.invoke("window:close")}
        className="rounded p-1.5 text-muted-foreground hover:bg-destructive hover:text-white"
        aria-label="Close"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

export function VaultGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>("loading");
  const [passcode, setPasscode] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.electron
      .invoke("vault:status")
      .then((s: VaultStatus) => setState(s))
      .catch(() => setState("locked"));
  }, []);

  if (state === "unlocked") return <>{children}</>;

  if (state === "loading") {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-muted-foreground">
        <Loader2 className="size-6 animate-spin" />
      </div>
    );
  }

  const isSetup = state === "uninitialized";

  async function submit() {
    setError(null);
    if (passcode.length < 6) return setError(S.tooShort);
    if (isSetup && passcode !== confirm) return setError(S.mismatch);

    setBusy(true);
    try {
      const channel = isSetup ? "vault:setup" : "vault:unlock";
      const res: VaultResult = await window.electron.invoke(channel, passcode);
      if (res.ok) {
        setState("unlocked");
        return;
      }
      setError(res.error === "wrong_passcode" ? S.wrong : res.error === "too_short" ? S.tooShort : S.failed);
    } catch {
      setError(S.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <TitleBar />
      <div className="flex flex-1 items-center justify-center px-6 pb-16">
        <div className="w-full max-w-sm">
          <div className="mb-6 flex flex-col items-center text-center">
            <div className="mb-3 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
              {isSetup ? <ShieldCheck className="size-6" /> : <Lock className="size-6" />}
            </div>
            <h1 className="text-lg font-semibold">{isSetup ? S.setupTitle : S.unlockTitle}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{isSetup ? S.setupHint : S.unlockHint}</p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            className="flex flex-col gap-3"
          >
            <input
              type="password"
              autoFocus
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={S.passcode}
              className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
            />
            {isSetup && (
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={S.confirm}
                className="rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary"
              />
            )}
            {error && <p className="text-sm text-destructive">{error}</p>}
            <button
              type="submit"
              disabled={busy}
              className="mt-1 flex items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {busy && <Loader2 className="size-4 animate-spin" />}
              {isSetup ? S.create : S.unlock}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
