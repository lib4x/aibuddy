import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Icon } from "@iconify/react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { useChatContext } from "../chat-context";

const schema = z.object({
  content: z.string().min(1),
});

export function MessageInput() {
  const { t } = useTranslation("chat");
  const { conversationId, sendMessage, isStreaming, abort } = useChatContext();

  const {
    register,
    handleSubmit,
    formState: { isSubmitSuccessful },
    setFocus,
    reset,
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { content: "" },
  });

  useEffect(() => {
    if (isSubmitSuccessful) reset();
  }, [isSubmitSuccessful, reset]);

  useEffect(() => {
    reset();
    setTimeout(() => setFocus("content"));
  }, [conversationId, reset, setFocus]);

  const onSubmit = (formData: { content: string }) => {
    sendMessage(formData.content);
  };

  return (
    <div className="shrink-0 px-4 pt-1 pb-2">
      <form
        onSubmit={handleSubmit(onSubmit)}
        autoComplete="off"
        className="bg-background mx-auto flex max-w-5xl items-center gap-1 rounded-2xl border px-2 py-1.5 shadow-sm transition-shadow focus-within:shadow-md"
      >
        <Button variant="ghost" size="icon" type="button" className="size-8 shrink-0 rounded-full">
          <Icon icon="mdi:paperclip" className="size-4.5" />
        </Button>
        <Input
          {...register("content")}
          disabled={isStreaming}
          aria-label={t("input.writeMessage")}
          className="placeholder:text-muted-foreground h-9 w-full border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
          placeholder={isStreaming ? t("input.agentThinking") : t("input.writeMessage")}
        />
        <div className="flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="icon" type="button" className="size-8 rounded-full">
            <Icon icon="mdi:emoticon-outline" className="size-4.5" />
          </Button>
          {isStreaming ? (
            <Button type="button" size="icon" variant="destructive" className="size-8 rounded-full" onClick={abort}>
              <Icon icon="mdi:stop" className="size-4" />
            </Button>
          ) : (
            <Button type="submit" size="icon" className="size-8 rounded-full">
              <Icon icon="mdi:send-variant" className="size-4" />
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
