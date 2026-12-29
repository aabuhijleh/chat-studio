import { type CustomHotkeys, HotkeysProvider } from "@tanstack/react-hotkeys";
import {
  createRootRoute,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Navigate,
  RouterProvider,
} from "@tanstack/react-router";
import { createRoot } from "react-dom/client";

import { NewChat } from "./components/new-chat";
import { isSettingsPage } from "./components/settings/catalog";
import { SettingsView } from "./components/settings/view";
import { ChatPage, Shell } from "./components/shell";
import { Welcome } from "./components/welcome";
import { Button } from "./components/ui/button";
import { TooltipProvider } from "./components/ui/tooltip";
import { appHotkeys } from "./hotkeys";
import { ready, start, summaries } from "./session/studio";
import { useStore } from "./lib/store";
import { updateSettings, useSetting } from "./settings";

/** A mistake in one part of the page takes the place of that part only, and says what to do. */
function Broken({ error, reset }: ErrorComponentProps) {
  return (
    <main
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <h1 className="text-base font-medium">This part of the page stopped</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        That is a mistake in Chat Studio. Your chats, videos and what you wrote
        are safe.
      </p>
      <div className="flex gap-2">
        <Button onClick={() => reset()}>Try again</Button>
        <Button variant="outline" onClick={() => location.assign("/new")}>
          New chat
        </Button>
      </div>
      <code className="max-w-md text-xs break-words text-muted-foreground">
        {error instanceof Error ? error.message : String(error)}
      </code>
    </main>
  );
}

const root = createRootRoute({
  component: Shell,
  errorComponent: Broken,
  notFoundComponent: () => <Navigate to="/" />,
});

/** Goes to the chat you used last, once the server has said which one that is. The first start goes to the welcome page. */
function Home() {
  const loaded = useStore(ready);
  const welcomed = useSetting("welcomed");
  if (!loaded) return <main className="h-full" aria-busy="true" />;
  let last: { id: string; updatedAt: number } | null = null;
  for (const chat of summaries.all().values())
    if (!last || chat.updatedAt > last.updatedAt) last = chat;
  return last ? (
    <Navigate to="/chat/$chatId" params={{ chatId: last.id }} replace />
  ) : (
    <Navigate to={welcomed ? "/new" : "/welcome"} replace />
  );
}

const home = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: Home,
});

const newChat = createRoute({
  getParentRoute: () => root,
  path: "/new",
  component: NewChat,
});

const welcome = createRoute({
  getParentRoute: () => root,
  path: "/welcome",
  validateSearch: ({ agent }: Record<string, unknown>): { agent?: string } =>
    typeof agent === "string" ? { agent } : {},
  component: function WelcomeRoute() {
    const { agent } = welcome.useSearch();
    // The settings say whether you were here before.
    if (!useStore(ready)) return <main className="h-full" aria-busy="true" />;
    return <Welcome key={agent} first={agent} />;
  },
});

const chat = createRoute({
  getParentRoute: () => root,
  path: "/chat/$chatId",
  component: ChatPage,
});

const settingsPage = createRoute({
  getParentRoute: () => root,
  path: "/settings/$page",
  component: function SettingsRoute() {
    const { page } = settingsPage.useParams();
    return isSettingsPage(page) ? (
      <SettingsView page={page} />
    ) : (
      <Navigate to="/settings/$page" params={{ page: "appearance" }} />
    );
  },
});

const router = createRouter({
  routeTree: root.addChildren([home, newChat, welcome, chat, settingsPage]),
  defaultErrorComponent: Broken,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

function App() {
  // Loaded once from the server, then changed here.
  const hotkeys = useSetting("hotkeys") as CustomHotkeys;
  return (
    <HotkeysProvider
      appHotkeys={appHotkeys}
      customHotkeys={hotkeys}
      onCustomHotkeysChange={(next) => updateSettings({ hotkeys: next })}
    >
      <TooltipProvider delay={350}>
        <RouterProvider router={router} />
      </TooltipProvider>
    </HotkeysProvider>
  );
}

start();
createRoot(document.getElementById("root")!).render(<App />);
