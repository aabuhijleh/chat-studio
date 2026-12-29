import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { SidebarFrame, sidebarRow, SidebarToggle } from "../sidebar";
import { Input } from "../ui/input";
import {
  PAGE_GROUPS,
  PAGES,
  searchSettings,
  SETTINGS,
  type SettingsPage,
} from "./catalog";
import { SettingsContent } from "./pages";

export function SettingsNav({ page }: { page: SettingsPage }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const found = query.trim() ? searchSettings(query) : [];
  const go = (index: number) => {
    const id = found[index];
    if (id)
      void navigate({
        to: "/settings/$page",
        params: { page: SETTINGS[id].page },
        hash: id,
      });
  };
  return (
    <SidebarFrame>
      <Link to="/" className={sidebarRow(false)}>
        <ArrowLeftIcon />
        Back to chats
      </Link>
      <div className="relative my-3">
        <SearchIcon className="pointer-events-none absolute start-2.5 top-2 z-10 size-4 text-sidebar-muted-foreground" />
        <Input
          type="search"
          value={query}
          placeholder="Search settings"
          aria-label="Search settings"
          className="[&_input]:ps-8.5"
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown")
              setActive(Math.min(active + 1, found.length - 1));
            else if (event.key === "ArrowUp")
              setActive(Math.max(active - 1, 0));
            else if (event.key === "Enter") go(active);
            else if (event.key === "Escape" && query) {
              setQuery("");
              event.stopPropagation();
            } else return;
            event.preventDefault();
          }}
        />
      </div>
      {query.trim() ? (
        <div className="flex flex-col gap-0.5">
          {found.map((id, index) => (
            <button
              key={id}
              type="button"
              onMouseMove={() => setActive(index)}
              onClick={() => go(index)}
              className={sidebarRow(
                index === active,
                "h-auto flex-col items-start gap-0 py-1.5",
              )}
            >
              <span className="text-sidebar-foreground">
                {SETTINGS[id].title}
              </span>
              <span className="text-xs font-normal">
                {PAGES[SETTINGS[id].page].title}
              </span>
            </button>
          ))}
          {found.length === 0 && (
            <p className="px-2.5 py-6 text-center text-sm text-sidebar-muted-foreground">
              No settings found
            </p>
          )}
        </div>
      ) : (
        PAGE_GROUPS.map((group) => (
          <section key={group.title} aria-label={group.title} className="mb-4">
            <h2 className="px-2.5 pb-1 text-xs font-medium text-sidebar-muted-foreground">
              {group.title}
            </h2>
            {group.pages.map((id) => {
              const { icon: Icon, title } = PAGES[id];
              return (
                <Link
                  key={id}
                  to="/settings/$page"
                  params={{ page: id }}
                  aria-current={id === page ? "page" : undefined}
                  className={sidebarRow(id === page)}
                >
                  <Icon />
                  {title}
                </Link>
              );
            })}
          </section>
        ))
      )}
    </SidebarFrame>
  );
}

export function SettingsView({ page }: { page: SettingsPage }) {
  return (
    <main className="flex h-full flex-col">
      <header className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 px-3">
        <SidebarToggle />
        <h1 className="ps-1 text-sm font-medium">{PAGES[page].title}</h1>
      </header>
      <div
        key={page}
        className="topbar-scroll-fade min-h-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 pt-6 pb-16">
          <SettingsContent page={page} />
        </div>
      </div>
    </main>
  );
}
