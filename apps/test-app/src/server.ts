import { parseArgs } from "node:util";

import app from "./app.html" with { type: "text" };
import create from "./new.html" with { type: "text" };

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4700" },
    name: { type: "string", default: "Ledger" },
  },
});

const START = [
  ["Acme Supplies", "Apr 4", "$1,200.00", "Open"],
  ["Bright Dental", "Apr 6", "$340.50", "Paid"],
  ["Cedar & Sons", "Apr 9", "$89.99", "Open"],
  ["Dune Coffee", "Apr 12", "$615.00", "Open"],
  ["Elm Street Yoga", "Apr 15", "$210.00", "Paid"],
  ["Fern & Fable", "Apr 18", "$1,480.00", "Open"],
  ["Granite Works", "Apr 21", "$2,075.25", "Sent"],
].map(([customer, due, amount, state], index) => ({
  id: index + 1,
  customer: customer!,
  due: due!,
  amount: amount!,
  state: state!,
}));
let items = structuredClone(START);
let log: unknown[] = [];
const html = (page: unknown) =>
  new Response(page as string, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(values.port),
  routes: {
    "/": () => html(app),
    "/new": () => html(create),
    "/data": () => Response.json({ name: values.name, items }),
    "/log": {
      GET: () => Response.json(log),
      POST: async (request) => {
        log.push(JSON.parse(await request.text()));
        return new Response();
      },
    },
    "/reset": {
      POST: () => {
        items = structuredClone(START);
        log = [];
        return new Response();
      },
    },
    "/invoices": {
      POST: async (request) => {
        const { customer, amount } = JSON.parse(await request.text()) as {
          customer: string;
          amount: string;
        };
        items.push({
          id: items.length + 1,
          customer,
          due: "Apr 30",
          amount,
          state: "Open",
        });
        return new Response();
      },
    },
    "/pay/:id": {
      POST: (request) => {
        items = items.map((item) =>
          item.id === Number(request.params.id)
            ? { ...item, state: "Paid" }
            : item,
        );
        return new Response();
      },
    },
    "/send": {
      POST: () => {
        items = items.map((item) =>
          item.state === "Open" ? { ...item, state: "Sent" } : item,
        );
        return new Response();
      },
    },
  },
});
console.log(`Ledger is running at ${server.url}`);
