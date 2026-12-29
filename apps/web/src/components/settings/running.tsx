import { formatSize, type InstanceStatus } from "@chat-studio/contracts";
import { useEffect, useState } from "react";

import { call } from "~/session/api";
import { login, newer, summaries } from "~/session/studio";
import { notify } from "~/ui";

import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { longAgo, ReleaseNotes, UpdateCommand } from "../update";
import { useHalfMinute } from "../use-now";
import { SETTINGS } from "./catalog";
import { Row, Section, SwitchRow } from "./parts";

/** Asks every few seconds, and only while this page is open. */
function useInstances() {
  const [list, setList] = useState<readonly InstanceStatus[] | null>(null);
  useEffect(() => {
    let current = true;
    const look = () => {
      if (!document.hidden)
        void call("app.instances").then(
          (value) => current && setList(value),
          () => {},
        );
    };
    look();
    const timer = setInterval(look, 3000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, []);
  return list;
}

function AtLogin() {
  const status = login.use();
  return (
    <Section title="Start">
      <Row
        id="login"
        control={
          <Switch
            aria-label={SETTINGS.login.title}
            checked={status?.on ?? false}
            disabled={!status || status.problem !== null}
            onCheckedChange={(on) =>
              void call("login.set", { on }).catch((error: Error) => {
                notify(error.message);
                void login.load();
              })
            }
          />
        }
      >
        {status?.problem && (
          <p className="mt-2 text-sm text-pretty text-muted-foreground">
            {status.problem}
          </p>
        )}
      </Row>
    </Section>
  );
}

function Updates() {
  const status = newer.use();
  const now = useHalfMinute();
  const [checking, setChecking] = useState(false);
  if (!status) return null;
  const { version, works, available, checkedAt, problem, releasesUrl } = status;
  const words = [
    `You have ${version}.`,
    !works
      ? "It runs from its source code, so it updates with Git."
      : available
        ? `${available.version} is ${available.installed ? "installed, and starts after a restart" : "available"}.`
        : checkedAt !== null && "That is the newest version.",
    works && checkedAt !== null && `Checked ${longAgo(checkedAt, now)}.`,
  ];
  return (
    <Section title="Updates">
      <Row
        id="version"
        control={
          works && (
            <Button
              variant="outline"
              size="sm"
              disabled={checking}
              onClick={() => {
                setChecking(true);
                void newer.load(true).finally(() => setChecking(false));
              }}
            >
              {checking && <Spinner aria-hidden="true" role="presentation" />}
              {checking ? "Checking…" : "Check now"}
            </Button>
          )
        }
      >
        <p
          role="status"
          className="mt-0.5 text-sm text-pretty text-muted-foreground"
        >
          {words.filter(Boolean).join(" ")}
          {problem && ` The last check did not work. ${problem}`}
        </p>
        {available && (
          <div className="mt-4 flex flex-col gap-4">
            <ReleaseNotes available={available} releasesUrl={releasesUrl} />
            <UpdateCommand available={available} />
          </div>
        )}
      </Row>
      {works && <SwitchRow id="checkUpdates" />}
    </Section>
  );
}

export function Running() {
  const instances = useInstances();
  return (
    <>
      <AtLogin />
      <Updates />
      <p className="px-1 text-sm text-pretty text-muted-foreground">
        Browsers, agents and encoders start when a chat needs them. They close
        after ten quiet minutes. Parts of one browser share memory, so the real
        use is lower than the sum.
      </p>
      {instances
        ?.toSorted((a, b) => Number(b.running) - Number(a.running))
        .map((instance) => (
          <Section
            key={instance.name}
            title={instance.name === "main" ? "Main" : instance.name}
            note={
              instance.running ? (
                <a
                  href={instance.url}
                  className="underline-offset-2 hover:underline"
                >
                  {instance.url}
                </a>
              ) : (
                "Not running"
              )
            }
          >
            {instance.processes.length > 0 ? (
              <div className="overflow-x-auto px-4 py-2">
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-start text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1.5 text-start font-medium">Part</th>
                      <th className="py-1.5 text-start font-medium">Chat</th>
                      <th className="py-1.5 text-end font-medium">Processor</th>
                      <th className="py-1.5 ps-4 text-end font-medium">
                        Memory
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {instance.processes.map((process) => (
                      <tr
                        key={process.pid}
                        className="border-t border-border/50"
                      >
                        <td className="py-2">{process.name}</td>
                        <td className="max-w-52 truncate py-2 pe-4 text-muted-foreground">
                          {process.chat
                            ? summaries.get(process.chat)?.title
                            : ""}
                        </td>
                        <td className="py-2 text-end">{process.cpu}%</td>
                        <td className="py-2 ps-4 text-end">
                          {formatSize(process.bytes)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="px-4 py-3.5 text-sm break-all text-muted-foreground">
                {instance.checkout}
              </p>
            )}
          </Section>
        ))}
    </>
  );
}
