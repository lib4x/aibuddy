import { useRef, useState } from "react";
import { Camera, Loader2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { getAgentInitials } from "@/components/agent-avatar";
import { useUploadClientOptional } from "@/context/service-context";

// Client-side downscale before upload — an avatar never needs more than this,
// and it keeps the stored asset small. Matches the admin editor's old behaviour.
const AVATAR_MAX_DIM = 512;
const AVATAR_QUALITY = 0.85;

async function resizeAvatar(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = url;
    });
    const ratio = Math.min(AVATAR_MAX_DIM / img.width, AVATAR_MAX_DIM / img.height, 1);
    const width = Math.round(img.width * ratio);
    const height = Math.round(img.height * ratio);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return file;
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", AVATAR_QUALITY));
    if (blob === null) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Square avatar with click-to-upload — matches how AgentAvatar renders elsewhere
 * (theme backing only for initials, with a single rounded edge on the image).
 * Upload is web-only; without an upload client the existing avatar is read-only.
 */
export function AvatarUploader({
  value,
  name,
  onChange,
}: {
  value: string | null;
  name: string;
  onChange: (next: string | null) => void;
}) {
  const { t } = useTranslation("chat");
  const upload = useUploadClientOptional();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file === undefined || upload === undefined) return;
    setUploading(true);
    try {
      const { url } = await upload.uploadFile(await resizeAvatar(file));
      onChange(url);
    } finally {
      setUploading(false);
      if (inputRef.current !== null) inputRef.current.value = "";
    }
  };

  const initials = getAgentInitials(name);
  return (
    <div className="group relative size-14 shrink-0">
      <button
        type="button"
        onClick={() => upload !== undefined && !uploading && inputRef.current?.click()}
        aria-label={t("experts.editor.field.avatarUpload")}
        className={cn(
          "text-primary-foreground focus-visible:ring-ring flex size-14 items-center justify-center rounded-md text-lg font-semibold focus-visible:ring-2 focus-visible:outline-none",
          // Keep theme color out of translucent image edges; only initials need a backing.
          value === null && "bg-primary",
          upload !== undefined ? "cursor-pointer" : "cursor-default",
        )}
      >
        {value !== null ? (
          <img src={value} alt="" className="size-full rounded-[inherit] object-cover" />
        ) : (
          <span aria-hidden="true">{initials}</span>
        )}
      </button>
      {upload !== undefined && (
        <span className="pointer-events-none absolute inset-0 hidden items-center justify-center rounded-md bg-black/45 group-hover:flex">
          {uploading ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin text-white" />
          ) : (
            <Camera aria-hidden="true" className="size-4 text-white" />
          )}
        </span>
      )}
      {upload !== undefined && value !== null && !uploading && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onChange(null);
          }}
          aria-label={t("experts.editor.field.avatarRemove")}
          className="bg-background focus-visible:ring-ring absolute -top-1.5 -right-1.5 hidden size-5 items-center justify-center rounded-full border shadow-sm group-hover:flex focus-visible:ring-2 focus-visible:outline-none"
        >
          <X aria-hidden="true" className="size-3" />
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={handleFile}
      />
    </div>
  );
}
