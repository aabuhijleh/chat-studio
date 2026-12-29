import { existsSync } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import {
  API,
  type Attachment,
  extensionOf,
  kindOf,
  MAX_BYTES,
  type Method,
  type Problem,
} from "@chat-studio/contracts";
import type { HTMLBundle, Server } from "bun";
import { Schema } from "effect";

import type { Handlers } from "./reads";
import type { Log } from "./log";
import type { Hub, Session } from "./live";
import { Viewer } from "./live";
import type { Chats } from "./chat/chats";
import { messageOf, Refusal } from "./refusal";
import type { Storage } from "./storage";

/** A name from an address or a header. One that is not written properly is no name. */
const readable = (name: string) => {
  try {
    return decodeURIComponent(name);
  } catch {
    return "";
  }
};

const readers = Object.fromEntries(
  Object.entries(API).map(([name, { input }]) => [
    name,
    Schema.decodeUnknownSync(input as Schema.ConstraintDecoder<unknown>),
  ]),
);
const STATUS: Record<Problem["code"], number> = {
  invalid: 400,
  missing: 404,
  refused: 409,
  failed: 500,
};

/** Runs one request and turns whatever happens into an answer a program can read. */
export async function answer(
  handlers: Handlers,
  name: string,
  body: unknown,
  log: Log,
): Promise<{
  status: number;
  body: { ok: true; value: unknown } | { ok: false; problem: Problem };
}> {
  const refuse = (problem: Problem) => ({
    status: STATUS[problem.code],
    body: { ok: false as const, problem },
  });
  if (!Object.hasOwn(API, name))
    return refuse({
      code: "missing",
      message: `There is no request called ${name}.`,
    });
  let input: unknown;
  try {
    input = readers[name]!(body ?? {});
  } catch (error) {
    return refuse({ code: "invalid", message: messageOf(error).slice(0, 500) });
  }
  try {
    const value = await (
      handlers[name as Method] as (input: unknown) => unknown
    )(input);
    return {
      status: 200,
      body: { ok: true, value: value === undefined ? {} : value },
    };
  } catch (error) {
    if (error instanceof Refusal)
      return refuse({ code: error.code, message: error.message });
    log.error(`The request ${name} failed`, {
      error:
        error instanceof Error ? (error.stack ?? error.message) : String(error),
    });
    return refuse({
      code: "failed",
      message:
        "Something went wrong inside Chat Studio. The log has the details.",
    });
  }
}

/**
 * Whether a request comes from Chat Studio's own page or from a program on this computer.
 * Another website can make your browser send requests here, but it cannot hide where they come from.
 */
export function trusted(request: Request, hosts: ReadonlySet<string>): boolean {
  if (!hosts.has((request.headers.get("host") ?? "").toLowerCase()))
    return false;
  const origin = request.headers.get("origin");
  if (origin && !hosts.has(origin.replace(/^https?:\/\//, "").toLowerCase()))
    return false;
  const site = request.headers.get("sec-fetch-site");
  if (site === null || site === "same-origin" || site === "none") return true;
  // Following a link from another page to ours is fine. Loading our files into theirs is not.
  return (
    request.headers.get("sec-fetch-mode") === "navigate" &&
    request.headers.get("sec-fetch-dest") === "document" &&
    request.method === "GET" &&
    !new URL(request.url).pathname.startsWith("/api/")
  );
}

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".jpg": "image/jpeg",
};
/** Uploaded files are shown, never run. */
const SAFE =
  /^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/|audio\/|application\/pdf)/;

async function file(
  request: Request,
  path: string,
  type: string,
  download?: string,
): Promise<Response> {
  if (!existsSync(path)) return new Response("Not found", { status: 404 });
  const { size, mtimeMs } = await stat(path);
  const headers: Record<string, string> = {
    "content-type": type,
    "accept-ranges": "bytes",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "private, max-age=3600",
    etag: `"${size}-${Math.round(mtimeMs)}"`,
    ...(type !== "application/pdf" && {
      "content-security-policy": "default-src 'none'; sandbox",
    }),
    ...(download && {
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(download)}`,
    }),
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (!range)
    return new Response(Bun.file(path), {
      headers: { ...headers, "content-length": String(size) },
    });
  const from = range[1]
    ? Number(range[1])
    : Math.max(0, size - Number(range[2]));
  const to =
    range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (from > to || from >= size)
    return new Response(null, {
      status: 416,
      headers: { "content-range": `bytes */${size}` },
    });
  return new Response(Bun.file(path).slice(from, to + 1), {
    status: 206,
    headers: {
      ...headers,
      "content-range": `bytes ${from}-${to}/${size}`,
      "content-length": String(to - from + 1),
    },
  });
}

export interface HttpOptions {
  port: number;
  /** Try other ports when this one is taken. */
  search: boolean;
  names: string[];
  handlers: Handlers;
  chats: Chats;
  hub: Hub;
  storage: Storage;
  uploads: string;
  /** The built page, or while developing the source, which rebuilds itself. */
  page: ((request: Request) => Promise<Response>) | HTMLBundle;
  dev: boolean;
  log: Log;
  hello(viewer: Viewer): void;
}

export interface Http {
  server: Server<Session>;
  port: number;
  /** Also answers under this address, such as a portless one. */
  trust(host: string): void;
}

export function serve(options: HttpOptions): Http {
  const hosts = new Set<string>();
  const { handlers, chats, hub, log, uploads, storage } = options;
  const guarded =
    <P extends string>(
      work: (
        request: Bun.BunRequest<P>,
        server: Server<Session>,
      ) => Promise<Response | undefined> | Response | undefined,
    ) =>
    (request: Bun.BunRequest<P>, server: Server<Session>) =>
      trusted(request, hosts)
        ? work(request, server)
        : new Response("Chat Studio only answers its own page.", {
            status: 403,
          });
  const id = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const start = (port: number) =>
    Bun.serve<Session>({
      hostname: "127.0.0.1",
      port,
      development: options.dev && { hmr: true, console: true },
      idleTimeout: 0,
      maxRequestBodySize: MAX_BYTES + 1024,
      routes: {
        "/api/live": guarded((request, server) =>
          server.upgrade(request, { data: { viewer: null } })
            ? undefined
            : new Response("Open this as a WebSocket.", { status: 426 }),
        ),
        "/api/health": guarded(() => Response.json({ ok: true })),
        "/api/upload": {
          POST: guarded(async (request) => {
            const name = readable(request.headers.get("x-file-name") ?? "")
              .replaceAll(/[/\\\0]/g, "_")
              .slice(0, 200);
            if (!name || name === "." || name === "..")
              return Response.json(
                { message: "The file has no name." },
                { status: 400 },
              );
            const type = request.headers.get("content-type") ?? "";
            const file = crypto.randomUUID();
            const folder = join(uploads, file);
            await mkdir(folder, { recursive: true, mode: 0o700 });
            const size = await Bun.write(
              join(folder, name),
              new Response(request.body),
            );
            if (size > MAX_BYTES) {
              await rm(folder, { recursive: true, force: true });
              return Response.json(
                { message: "Files can be up to 200 MB." },
                { status: 413 },
              );
            }
            const kind = kindOf({ name, type });
            const attachment: Attachment = {
              id: file,
              name,
              size,
              type,
              kind,
              ...(kind === "text" && {
                excerpt: await Bun.file(join(folder, name))
                  .slice(0, 600)
                  .text(),
              }),
            };
            return Response.json(attachment);
          }),
        },
        "/api/:method": {
          POST: guarded(async (request) => {
            // A form on another site cannot send this type without asking first.
            if (
              !request.headers
                .get("content-type")
                ?.startsWith("application/json")
            )
              return Response.json(
                {
                  ok: false,
                  problem: { code: "invalid", message: "Send JSON." },
                },
                { status: 415 },
              );
            const body: unknown = await request.json().catch(() => null);
            const result = await answer(
              handlers,
              request.params.method ?? "",
              body,
              log,
            );
            return Response.json(result.body, { status: result.status });
          }),
        },
        "/files/upload/:file/:name": guarded(async (request) => {
          const { file: which = "", name = "" } = request.params;
          if (!id.test(which))
            return new Response("Not found", { status: 404 });
          return upload(request, join(uploads, which), readable(name));
        }),
        "/files/chat/:chat/upload/:file/:name": guarded(async (request) => {
          const { chat = "", file: which = "", name = "" } = request.params;
          if (!id.test(which) || !id.test(chat))
            return new Response("Not found", { status: 404 });
          return upload(
            request,
            join(storage.chatFolder(chat), "uploads", which),
            readable(name),
          );
        }),
        "/files/chat/:chat/moment/:action": guarded(async (request) => {
          const { chat = "", action = "" } = request.params;
          if (!id.test(action) || !id.test(chat))
            return new Response("Not found", { status: 404 });
          return file(
            request,
            join(storage.chatFolder(chat), "moments", `${action}.jpg`),
            "image/jpeg",
          );
        }),
        "/files/chat/:chat/video/:video/:version/:name": guarded(
          async (request) => {
            const {
              chat = "",
              video = "",
              version = "",
              name = "",
            } = request.params;
            if (
              !id.test(chat) ||
              !/^[a-z0-9-]{1,60}$/.test(video) ||
              !/^\d+$/.test(version) ||
              !["video.mp4", "poster.jpg"].includes(name)
            )
              return new Response("Not found", { status: 404 });
            const download =
              new URL(request.url).searchParams.get("download") ?? undefined;
            return file(
              request,
              join(
                storage.chatFolder(chat),
                "videos",
                video,
                `v${version}`,
                name,
              ),
              TYPES[extname(name)]!,
              download,
            );
          },
        ),
        "/api/*": () => new Response("Not found", { status: 404 }),
        "/files/*": () => new Response("Not found", { status: 404 }),
        "/*":
          typeof options.page === "function"
            ? guarded(options.page)
            : options.page,
      },
      websocket: {
        maxPayloadLength: 1024 * 1024,
        open(socket) {
          const viewer = new Viewer(socket, chats, log);
          socket.data.viewer = viewer;
          hub.viewers.add(viewer);
          options.hello(viewer);
        },
        message: (socket, message) => socket.data.viewer?.hear(message),
        close(socket) {
          const { viewer } = socket.data;
          if (!viewer) return;
          hub.viewers.delete(viewer);
          viewer.close();
        },
      },
    });
  let server: Server<Session> | null = null;
  for (let attempt = 0; !server; attempt++) {
    // After a few taken ports, let the system choose a free one.
    const port =
      options.port === 0 || attempt > 20 ? 0 : options.port + attempt;
    try {
      server = start(port);
    } catch (error) {
      if (!options.search || port === 0)
        throw new Refusal(
          `Port ${port} is taken by another program. Choose another one with --port. (${messageOf(error)})`,
        );
    }
  }
  const port = server.port!;
  const trust = (host: string) => hosts.add(host.toLowerCase());
  for (const name of ["127.0.0.1", "localhost", ...options.names])
    trust(`${name}:${port}`);
  return { server, port, trust };
}

async function upload(
  request: Request,
  folder: string,
  name: string,
): Promise<Response> {
  // The name comes from the folder, not from the address, so nothing outside the folder can be asked for.
  const found = existsSync(folder)
    ? (await readdir(folder)).find((each) => each === name)
    : undefined;
  if (!found) return new Response("Not found", { status: 404 });
  const real = Bun.file(join(folder, found)).type;
  const type = SAFE.test(real)
    ? real
    : extensionOf(found) === "bin"
      ? "application/octet-stream"
      : "text/plain; charset=utf-8";
  return file(
    request,
    join(folder, found),
    type,
    new URL(request.url).searchParams.has("download") ? found : undefined,
  );
}
