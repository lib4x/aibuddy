import { AppToaster } from "@/components/app-toaster";
import type { AuthClient } from "@/contracts/auth.contract";
import type { ChatClient } from "@/contracts/chat.contract";
import type { AgentTransport } from "@/contracts/transport.contract";
import type { Language } from "@/i18n/i18n";
import { I18nProvider } from "@/i18n/provider";
import { ThemeProvider } from "@/theme/theme-provider";

import { AppConfigProvider, type AppConfig } from "./app-config";
import { PlatformProvider } from "./platform-context";
import { QueryProvider } from "./query-provider";
import { RouterProvider, type RouterAdapter } from "./router-context";
import { ClientProvider } from "./service-context";
import { TransportProvider } from "./transport-context";

interface AppProvidersProps {
  platform: "web" | "desktop";
  transport: AgentTransport;
  clients: { auth: AuthClient; chat: ChatClient };
  router: RouterAdapter;
  appConfig?: AppConfig;
  lng?: Language;
  children: React.ReactNode;
}

export function AppProviders({
  platform,
  transport,
  clients,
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
                  <ClientProvider clients={clients as any}>
                    {children}
                    <AppToaster />
                  </ClientProvider>
                </TransportProvider>
              </PlatformProvider>
            </AppConfigProvider>
          </RouterProvider>
        </ThemeProvider>
      </I18nProvider>
    </QueryProvider>
  );
}
