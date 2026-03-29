import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { useChatContext } from "../chat-context";
import { getInitials } from "../data";

const images = [
  { id: "1", src: "/images/foods/food-4.jpg" },
  { id: "2", src: "/images/objects/object-2.jpg" },
  { id: "3", src: "/images/foods/food-11.jpg" },
  { id: "4", src: "/images/foods/food-9.jpg" },
  { id: "5", src: "/images/objects/object-3.jpg" },
  { id: "6", src: "/images/objects/object-4.jpg" },
  { id: "7", src: "/images/foods/food-7.jpg" },
  { id: "8", src: "/images/objects/object-5.jpg" },
  { id: "9", src: "/images/objects/object-6.jpg" },
  { id: "10", src: "/images/objects/object-7.jpg" },
  { id: "11", src: "/images/objects/object-8.jpg" },
  { id: "12", src: "/images/objects/object-9.jpg" },
];

export function ChatDetailPanel() {
  const { t } = useTranslation("chat");
  const { showProfile, currentChat, setShowProfile } = useChatContext();

  if (!showProfile || !currentChat) return null;

  return (
    <Island className="animate-in slide-in-from-right-10 flex w-96 shrink-0 flex-col duration-300">
      <div className="flex h-12 shrink-0 items-center justify-between px-4">
        <h3 className="text-foreground truncate text-sm leading-none font-medium">{t("detail.chatInfo")}</h3>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setShowProfile(false)}
          className="hover:bg-destructive/10 hover:text-destructive h-7 w-7"
        >
          <Icon icon="mdi:close-circle-outline" className="size-4" />
        </Button>
      </div>

      <div className="flex min-h-0 grow flex-col overflow-y-auto px-4">
        <div className="flex flex-col items-center">
          <Avatar className="size-20">
            <AvatarImage src={currentChat.profile.avatar} alt={currentChat.profile.name} />
            <AvatarFallback className="text-lg">{getInitials(currentChat.profile.name)}</AvatarFallback>
          </Avatar>
          <h3 className="text-foreground mt-4 text-base font-semibold">{currentChat.profile.name}</h3>
          <p className="text-muted-foreground text-sm">{t("detail.frontendDeveloper")}</p>
        </div>

        <div className="mt-3 flex justify-center gap-1">
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full">
            <Icon icon="mdi:phone-outline" className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full">
            <Icon icon="mdi:video-outline" className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full">
            <Icon icon="mdi:email-outline" className="size-4" />
          </Button>
        </div>

        <Tabs defaultValue="images" className="mt-4">
          <TabsList className="h-auto w-full justify-start gap-0 rounded-none border-b pb-0">
            <TabsTrigger value="images" className="rounded-none px-3 py-2">
              {t("detail.images")}
            </TabsTrigger>
            <TabsTrigger value="files" className="rounded-none px-3 py-2">
              {t("detail.files")}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="images" className="mt-4">
            <div className="grid grid-cols-4 gap-1.5">
              {images.map((image) => (
                <img
                  className="aspect-square rounded-md object-cover object-center"
                  key={image.id}
                  src={image.src}
                  alt={"image" + image.id}
                />
              ))}
            </div>
          </TabsContent>
          <TabsContent value="files" className="mt-4">
            <div className="flex flex-col space-y-3">
              {[
                { name: "Final.fig", size: "45 MB", color: "bg-secondary/20" },
                { name: "Report.docs", size: "3.5 MB", color: "bg-blue-100 dark:bg-blue-900/30" },
                { name: "Thebook.pdf", size: "14 MB", color: "bg-amber-100 dark:bg-amber-900/30" },
              ].map((file) => (
                <div key={file.name} className="flex items-center gap-3">
                  <div className={`flex size-10 items-center justify-center rounded-lg ${file.color}`}>
                    <Icon icon="mdi:chart-bar" className="text-foreground size-5" />
                  </div>
                  <div>
                    <p className="text-foreground text-sm font-medium">{file.name}</p>
                    <p className="text-muted-foreground text-xs">{file.size}</p>
                  </div>
                </div>
              ))}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <div className="flex h-12 shrink-0 items-center justify-between border-t px-4">
        <Label htmlFor="notification-switch" className="text-foreground cursor-pointer text-sm font-medium">
          {t("detail.notification")}
        </Label>
        <Switch id="notification-switch" defaultChecked />
      </div>
    </Island>
  );
}
