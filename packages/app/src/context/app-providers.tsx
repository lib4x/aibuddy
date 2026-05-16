import { AppToaster } from "@/components/app-toaster";
import type { AuthService } from "@/contracts/auth.contract";
import type { ChatService } from "@/contracts/chat.contract";
import type { AgentTransport } from "@/contracts/transport.contract";
import type { Language } from "@/i18n/i18n";
import { I18nProvider } from "@/i18n/provider";
import { ThemeProvider } from "@/theme/theme-provider";

import { AppConfigProvider, type AppConfig } from "./app-config";
import { PlatformProvider } from "./platform-context";
import { QueryProvider } from "./query-provider";
import { RouterProvider, type RouterAdapter } from "./router-context";
import { ServiceProvider } from "./service-context";
import { TransportProvider } from "./transport-context";

interface AppProvidersProps {
  platform: "web" | "desktop";
  transport: AgentTransport;
  services: { auth: AuthService; chat: ChatService };
  router: RouterAdapter;
  appConfig?: AppConfig;
  lng?: Language;
  children: React.ReactNode;
}

export function AppProviders({
  platform,
  transport,
  services,
  router,
  appConfig = {},
  lng,
  children,
}: AppProvidersProps) {
  return (
    <QueryProvider>
      <I18nProvider lng={lng}>
        <ThemeProvider>
          <RouterProvider adapter={router}>
            <AppConfigProvider config={appConfig}>
              <PlatformProvider platform={platform}>
                <TransportProvider transport={transport}>
                  <ServiceProvider services={services as any}>
                    {children}
                    <AppToaster />
                  </ServiceProvider>
                </TransportProvider>
              </PlatformProvider>
            </AppConfigProvider>
          </RouterProvider>
        </ThemeProvider>
      </I18nProvider>
    </QueryProvider>
  );
}
