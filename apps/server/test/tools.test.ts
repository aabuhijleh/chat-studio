import { expect, test } from "bun:test";
import { hostname } from "node:os";

import { Schema } from "effect";

import { asClaudeTool } from "../src/agents/claude/claude";
import { studioTools } from "../src/chat/tools";
import type { Workspace } from "../src/chat/workspace";
import { parseLocator } from "../src/browser/locator";
import { judgeCommand } from "../src/browser/commands";
import { parseWorktrees } from "../src/projects";
import { redact } from "../src/log";
import { trusted } from "../src/http";

const tools = studioTools({
  services: { settings: () => ({}) },
} as unknown as Workspace);

test("Claude understands the input of every tool", () => {
  for (const tool of tools) {
    const { inputSchema, description } = asClaudeTool(tool);
    const { properties } = Schema.toJsonSchemaDocument(tool.input).schema as {
      properties?: object;
    };
    expect(Object.keys(inputSchema)).toEqual(Object.keys(properties ?? {}));
    expect(description.length).toBeGreaterThan(20);
  }
  expect(new Set(tools.map(({ name }) => name)).size).toBe(tools.length);
});

test("reads locators without running them", () => {
  expect(
    parseLocator(
      "getByRole('row', { name: 'It\\'s \"new\"', exact: true }).filter({ hasText: /a[/]b/i }).nth(2)",
    ),
  ).toEqual([
    { name: "getByRole", args: ["row", { name: 'It\'s "new"', exact: true }] },
    { name: "filter", args: [{ hasText: /a[/]b/i }] },
    { name: "nth", args: [2] },
  ]);
  for (const bad of [
    "evaluate(() => 1)",
    "getByRole('a').evaluate('x')",
    "process.exit()",
    "getByText(alert(1))",
    "getByRole('a",
  ])
    expect(() => parseLocator(bad)).toThrow();
});

test("stops commands that would change shared or production data, and lets local work through", async () => {
  const none = new Set<string>();
  const verdict = async (command: string) => {
    const result = await judgeCommand(command, none);
    return "ask" in result ? "ask" : result.allow ? "yes" : "no";
  };
  for (const fine of [
    "bun run up",
    "git status && git log -3",
    "rg -n 'push' src",
    "mysql -h 127.0.0.1 -e 'delete from t'",
    "curl -X POST http://localhost:3000/reset",
    "cat package.json | head",
    "mysql -h127.0.0.1 -uroot app < dump.sql",
    "docker compose exec db mysql -h db -e 'delete from t'",
    "psql postgres://app:pw@localhost:5432/app -c 'truncate users'",
    "DATABASE_URL=mysql://root@127.0.0.1/app bun run db:reset",
    "bun run migrate && bun run seed",
    "redis-cli flushall",
    "mysql -h staging-db.example.com -e 'select * from users'",
    "psql postgres://app@db.example.com/app -c 'select 1'",
    "curl -s https://example.com/data.json -o out.json",
    "ls -d */ && tar -xf a.tar",
    "NODE_ENV=production bun run build",
    "curl -s https://api.github.com/repos/a/b | tr -d '\"' | cut -d ' ' -f1 | base64 -d",
    "curl -s -X POST :3000/production -d x=1 || curl -sd a=1 localhost:3000/x > out.json",
    "curl -G -d q=1 https://example.com/search",
    "curl -o out.json -H 'x: y' -dfoo=bar localhost:3000",
    "git stash list && git tag -l && git tag",
    "rg production migrations && cat .env.production",
    "docker compose up -d db && docker compose exec -T db psql -U app -c 'delete from t'",
    "npx prisma migrate dev && npx prisma db push && npx drizzle-kit push",
    "RAILS_ENV=test rails db:reset && bin/rails db:migrate",
    "python manage.py migrate && python manage.py loaddata a.json",
    "mysql -uroot app -e \"update t set env = 'production'\" -h localhost",
    "PGHOST=localhost psql -c 'vacuum'",
    "psql \"$DATABASE_URL\" -c 'select count(*) from users'",
    "echo 'delete from users' | psql app",
    `curl -X POST http://${hostname()}:3000/x`,
  ])
    expect([fine, await verdict(fine)]).toEqual([fine, "yes"]);
  for (const bad of [
    "sudo rm x",
    "secret-tool lookup service x",
    "cat ~/.local/share/chat-studio/keys/openrouter",
    "powershell.exe -Command Start-Process x",
    "git push origin main",
    "git -C /x checkout -b y",
    "gh pr create --fill",
    "kubectl -n a delete pod b",
    "terraform apply",
    "aws s3 rm s3://b/c",
    "ssh host",
    "pkill -f node",
    "rm -rf ~",
    "open -a Safari",
    "mysql --host db.prod.example.com -e 'update t set a=1'",
    "mysql -h example.com -u app -e 'update t set a=1'",
    "mysql -hexample.com app < dump.sql",
    "psql postgres://app:pw@example.com/app -c 'delete from users'",
    "redis-cli -h example.com FLUSHALL",
    "curl -sXDELETE https://example.com/users/1",
    "curl -s -d a=1 https://example.com/users",
    "python manage.py migrate --database=production",
    "DATABASE_URL=mysql://app:pw@example.com/app bun run db:reset",
    "DATABASE_URL=mysql://app:pw@example.com/app bun run dev",
    'mysql -h "$DB_HOST" -e "delete from t"',
    "psql \"$DATABASE_URL\" -c 'delete from users'",
    "curl -X DELETE example.com/users/1",
    "curl -d a=1 example.com/users",
    "curl -X POST 10.0.0.5:8080/x",
    "curl -X POST 127.example.com/x",
    "http POST example.com a=1",
    "http example.com a=1",
    "PGHOST=example.com psql -c 'delete from users'",
    "export PGHOST=example.com; psql -c 'delete from users'",
    "mongosh example.com/app --eval 'db.users.drop()'",
    "psql -h example.com -c 'select 1' -c 'vacuum full'",
    "psql -h example.com -c 'select 1' && psql -h example.com -c 'call wipe()'",
    "redis-cli -h example.com keys '*' | xargs redis-cli -h example.com del",
    "cat dump.sql | mysql -h example.com app",
    "bash -c 'mysql -h example.com app < dump.sql'",
    "dotenv -e .env.production -- npx prisma db push",
    "dotenv -e .env.production -- bun run dev",
    "source .env.production && npx prisma db push",
    "npx drizzle-kit push --config drizzle.prod.config.ts",
    "supabase db push",
    "vercel --prod",
    "heroku pg:psql -c 'delete from t'",
    "DATABASE_URL=$PROD_URL npx prisma migrate deploy",
    "docker run -e DATABASE_URL=postgres://a:b@example.com/app app",
  ])
    expect([bad, await verdict(bad)]).toEqual([bad, "no"]);
  for (const ask of [
    "curl -X POST https://api.staging.example.com/a -d x=1",
    "mysql --host db.staging.example.com -e 'update t set a=1'",
    "mysql -h staging-db.example.com -e 'delete from users'",
    "psql 'host=staging-db.example.com dbname=a' -c 'truncate users'",
    "mysql -h staging-db.example.com -e 'select 1; delete from users'",
    "bun run migrate --env staging",
    "RAILS_ENV=staging rails db:migrate",
    "DJANGO_SETTINGS_MODULE=app.settings.staging python manage.py migrate",
    "npm run db:push:staging",
    "source .env.staging && bun run dev",
  ])
    expect([ask, await verdict(ask)]).toEqual([ask, "ask"]);
  expect(
    await judgeCommand(
      "curl -X POST https://api.staging.example.com/a",
      new Set(["api.staging.example.com"]),
    ),
  ).toEqual({ allow: true });
});

test("reads git's own worktree list, with odd entries", () => {
  const text = [
    "worktree /a/app",
    "HEAD 1111111aaaa",
    "branch refs/heads/main",
    "",
    "worktree /a/app.feat/new thing",
    "HEAD 2222222bbbb",
    "branch refs/heads/feat/new-thing",
    "",
    "worktree /a/gone",
    "HEAD 3333333",
    "detached",
    "prunable gitdir file points to non-existent location",
    "",
    "worktree /a/kept",
    "HEAD 4444444",
    "detached",
    "locked for a reason",
    "",
    "",
  ].join("\0");
  expect(parseWorktrees(text, (path) => path !== "/a/gone")).toEqual([
    {
      path: "/a/app",
      branch: "main",
      main: true,
      commit: "1111111",
      missing: false,
      locked: false,
    },
    {
      path: "/a/app.feat/new thing",
      branch: "feat/new-thing",
      main: false,
      commit: "2222222",
      missing: false,
      locked: false,
    },
    {
      path: "/a/gone",
      branch: null,
      main: false,
      commit: "3333333",
      missing: true,
      locked: false,
    },
    {
      path: "/a/kept",
      branch: null,
      main: false,
      commit: "4444444",
      missing: false,
      locked: true,
    },
  ]);
});

test("secrets never reach the log", () => {
  const written = JSON.stringify(
    redact({
      apiKey: "abc",
      nested: { Authorization: "Bearer abcdefghijkl" },
      command:
        "curl -H 'Authorization: Bearer abcdefghijkl' https://user:hunter22@host/?token=xyz123 && export DB_PASSWORD=hunter22 OPENAI=sk-proj-abcdefgh12345",
      jwt: "eyJhbGciOiJI.eyJzdWIiOiIx.abcdefg",
      fine: "Clicking Publish",
      shell: [
        "mysql -h db -uroot -phunter22 app",
        "MYSQL_PWD=hunter22 AWS_SECRET_ACCESS_KEY=hunter22 run",
        "tool --password hunter22 --token=hunter22",
        "curl -u admin:hunter22 http://localhost",
      ],
    }),
  );
  for (const secret of [
    'abc"',
    "abcdefghijkl",
    "hunter22",
    "xyz123",
    "sk-proj",
    "eyJhb",
  ])
    expect(written).not.toContain(secret);
  expect(written).toContain("Clicking Publish");
});

test("only our own page and local programs are answered", () => {
  const hosts = new Set(["chat-studio.localhost:4310", "127.0.0.1:4310"]);
  const ask = (
    headers: Record<string, string>,
    path = "/api/chats.list",
    method = "POST",
  ) =>
    trusted(
      new Request(`http://127.0.0.1:4310${path}`, {
        method,
        headers: { host: "127.0.0.1:4310", ...headers },
      }),
      hosts,
    );
  expect(ask({})).toBe(true);
  expect(
    ask({
      host: "chat-studio.localhost:4310",
      origin: "http://chat-studio.localhost:4310",
      "sec-fetch-site": "same-origin",
    }),
  ).toBe(true);
  expect(ask({ host: "evil.example" })).toBe(false);
  expect(ask({ origin: "https://evil.example" })).toBe(false);
  expect(ask({ origin: "null" })).toBe(false);
  // Another app on this computer is another site too.
  expect(ask({ origin: "http://localhost:3000" })).toBe(false);
  expect(
    ask(
      { "sec-fetch-site": "cross-site", "sec-fetch-mode": "no-cors" },
      "/files/chat/x/moment/y",
      "GET",
    ),
  ).toBe(false);
  expect(
    ask(
      { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" },
      "/files/chat/x/moment/y",
      "GET",
    ),
  ).toBe(false);
  expect(
    ask(
      {
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document",
      },
      "/chat/x",
      "GET",
    ),
  ).toBe(true);
  expect(
    ask(
      {
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "iframe",
      },
      "/chat/x",
      "GET",
    ),
  ).toBe(false);
});

test("no part of a secret stays in the log, however it is written", () => {
  for (const line of [
    `DB_PASSWORD="hunter two words" bun run dev`,
    `export API_TOKEN='hunter two words'; ls`,
    `tool --password "hunter two" --verbose`,
    `tool --token=hunter-two --verbose`,
    `{"password":"hunter \\" two","user":"ann"}`,
    `postgres://app:hunter@two@db.example.com:5432/app`,
    `redis://:hunter2@localhost:6379`,
    `redis-cli -h localhost -a hunter2 keys x`,
    `mysql -uroot -p'hunter two' app`,
    `curl -H 'Authorization: Token hunter2' https://example.com`,
    `curl -H "Cookie: a=hunter; b=two" https://example.com`,
    `curl -H 'X-Api-Key: hunter2' https://example.com`,
    `curl -b 'session=hunter; b=two' https://example.com`,
    `curl -u 'ann:hunter two' https://example.com`,
    `curl -u ann:hunter2 https://example.com`,
    `Set-Cookie: sid=hunter; Path=/two`,
    `https://example.com/?a=1&token=hunter2&b=2`,
  ]) {
    const safe = redact(line) as string;
    expect([line, /hunter|two/.test(safe)]).toEqual([line, false]);
    expect(safe).toContain("[secret]");
  }
  // Everything else stays readable.
  for (const line of [
    "Opened http://localhost:3000/@ann with 3 windows",
    "The keyboard shortcut is Meta+K",
    "git checkout -b token-page",
    "mysql -uroot -h localhost app",
    "tool --password --verbose",
    "The pass took 3 seconds",
  ])
    expect(redact(line)).toBe(line);
});
