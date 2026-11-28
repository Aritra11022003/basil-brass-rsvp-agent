import type { ReactNode } from "react";
import { AppFooter } from "./app-footer";
import { DemoProvider } from "./demo-provider";
import { EventBar } from "./event-bar";
import { EventNav } from "./event-nav";
import { GlobalBar } from "./global-bar";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <DemoProvider>
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-50 rounded-lg px-4 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to main content
      </a>
      <GlobalBar />
      <EventBar />
      <div className="flex flex-1">
        <aside className="border-border hidden w-64 shrink-0 border-r p-4 lg:block">
          <EventNav />
        </aside>
        <main id="main" className="bg-surface/50 min-w-0 flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
      <AppFooter />
    </DemoProvider>
  );
}
