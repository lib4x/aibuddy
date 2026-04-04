"use client";

import * as React from "react";
import { FileAudio, FileImage, FileText, FileVideo, Upload, X } from "lucide-react";
import { useDropzone, type DropzoneOptions } from "react-dropzone";

import { cn } from "@/lib/utils";

import { Button } from "./button";

function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

function getFileIcon(file: File) {
  const type = file.type.split("/")[0];
  switch (type) {
    case "image":
      return FileImage;
    case "video":
      return FileVideo;
    case "audio":
      return FileAudio;
    default:
      return FileText;
  }
}

interface FileUploadProps {
  value?: File[];
  onChange?: (files: File[]) => void;
  accept?: DropzoneOptions["accept"];
  maxFiles?: number;
  maxSize?: number;
  multiple?: boolean;
  disabled?: boolean;
  className?: string;
  classNames?: {
    root?: string;
    dropzone?: string;
    fileList?: string;
    fileItem?: string;
  };
  children?: React.ReactNode;
  preview?: "list" | "grid" | "none";
}

function FileUpload({
  value = [],
  onChange,
  accept,
  maxFiles,
  maxSize,
  multiple = true,
  disabled = false,
  className,
  classNames,
  children,
  preview = "list",
}: FileUploadProps) {
  const onDrop = React.useCallback(
    (acceptedFiles: File[]) => {
      const newFiles = multiple ? [...value, ...acceptedFiles] : acceptedFiles;
      const limited = maxFiles ? newFiles.slice(0, maxFiles) : newFiles;
      onChange?.(limited);
    },
    [value, onChange, multiple, maxFiles],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept,
    maxFiles,
    maxSize,
    multiple,
    disabled,
  });

  const removeFile = (index: number) => {
    const next = value.filter((_, i) => i !== index);
    onChange?.(next);
  };

  return (
    <div data-slot="file-upload" className={cn("flex flex-col gap-3", className, classNames?.root)}>
      <div
        {...getRootProps()}
        className={cn(
          "border-input hover:border-muted-foreground/50 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed px-6 py-8 text-center transition-colors",
          isDragActive && "border-primary bg-primary/5",
          disabled && "pointer-events-none opacity-50",
          classNames?.dropzone,
        )}
      >
        <input {...getInputProps()} />
        {children ?? (
          <>
            <Upload className="text-muted-foreground size-8" />
            <div className="text-muted-foreground text-sm">
              {isDragActive ? (
                <span>Drop files here</span>
              ) : (
                <span>
                  Drag & drop files here, or <span className="text-primary font-medium">browse</span>
                </span>
              )}
            </div>
            {maxSize && <p className="text-muted-foreground/60 text-xs">Max {formatBytes(maxSize)} per file</p>}
          </>
        )}
      </div>

      {preview !== "none" && value.length > 0 && (
        <div
          className={cn(
            preview === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2" : "flex flex-col gap-2",
            classNames?.fileList,
          )}
        >
          {value.map((file, index) =>
            preview === "grid" ? (
              <FileItemGrid
                key={`${file.name}-${index}`}
                file={file}
                onRemove={() => removeFile(index)}
                className={classNames?.fileItem}
              />
            ) : (
              <FileItemList
                key={`${file.name}-${index}`}
                file={file}
                onRemove={() => removeFile(index)}
                className={classNames?.fileItem}
              />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function FileItemList({ file, onRemove, className }: { file: File; onRemove: () => void; className?: string }) {
  const Icon = getFileIcon(file);

  return (
    <div data-slot="file-item" className={cn("border-input flex items-center gap-3 rounded-md border p-3", className)}>
      <div className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md">
        <Icon className="text-muted-foreground size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{file.name}</p>
        <p className="text-muted-foreground text-xs">{formatBytes(file.size)}</p>
      </div>
      <Button type="button" variant="ghost" size="icon-xs" onClick={onRemove}>
        <X />
      </Button>
    </div>
  );
}

function FileItemGrid({ file, onRemove, className }: { file: File; onRemove: () => void; className?: string }) {
  const isImage = file.type.startsWith("image/");
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!isImage) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, isImage]);

  return (
    <div
      data-slot="file-item"
      title={file.name}
      className={cn("group relative aspect-square overflow-hidden rounded-md border", className)}
    >
      {isImage && previewUrl ? (
        <img src={previewUrl} alt={file.name} className="size-full object-cover" />
      ) : (
        <div className="bg-muted flex size-full flex-col items-center justify-center gap-1 p-1 text-center">
          <FileText className="text-muted-foreground size-6" />
          <span className="line-clamp-2 text-[10px]">{file.name}</span>
        </div>
      )}
      <Button
        type="button"
        variant="secondary"
        size="icon-xs"
        onClick={onRemove}
        className="absolute top-1 right-1 opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
      >
        <X />
      </Button>
    </div>
  );
}

export { FileUpload, FileItemList, FileItemGrid };
export type { FileUploadProps };
