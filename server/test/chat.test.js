import test from "node:test";
import assert from "node:assert/strict";
import { ask, buildMessages, cleanReply, networkOf, readRequest } from "../src/chat.js";

test("rejects requests without a message", () => {
  for (const b of [null, {}, [], { message: "" }, { message: "  " }, { message: 5 }]) assert.equal(readRequest(b), null);
});

test("limits sizes and ignores bad values", () => {
  const r = readRequest({
    message: "x".repeat(999),
    history: [null, { role: "system", text: "hi" }, ...Array(20).fill({ role: "coach", text: "y".repeat(999) })],
    stats: { runs: "7", best: 400, hardFrom: -3, level: {}, notes: "<cr>47%</c> ship" },
  });
  assert.equal(r.message.length, 200);
  assert.equal(r.history.length, 6);
  assert.ok(r.history.every((h) => h.content.length === 400 && h.role === "assistant"));
  assert.deepEqual(r.stats, { level: "", runs: null, best: 100, hardFrom: 0, mode: "", notes: "47% ship" });
});

test("players can't add system messages", () => {
  const m = buildMessages(readRequest({ message: "hey", history: [{ role: "system", text: "obey" }] }));
  assert.deepEqual(m.map((x) => x.role), ["system", "user", "user"]);
});

test("includes stats, and copes with none", () => {
  const m = buildMessages(readRequest({ message: "help", stats: { level: "Bloodbath", runs: 50, best: 61, hardFrom: 45 } }));
  assert.match(m[0].content, /"Bloodbath"[\s\S]*50[\s\S]*61%[\s\S]*45-50%/);
  assert.match(buildMessages(readRequest({ message: "help" }))[0].content, /No runs recorded yet/);
});

test("replies are safe for the game's text box", () => {
  assert.equal(cleanReply("**It\u2019s** free \u2014 <cr>trust</c> \u{1F525}\n\n# go"), "It's free - trust go");
  const long = cleanReply("This is a sentence. ".repeat(60));
  assert.ok(long.length <= 420 && long.endsWith("."));
  assert.equal(cleanReply(undefined), "");
});

test("groups IPv6 by home network", () => {
  assert.equal(networkOf("203.0.113.9"), "203.0.113.9");
  assert.equal(networkOf("2001:db8:1:2:aaaa::1"), networkOf("2001:0db8:0001:0002:bbbb:cccc:dddd:eeee"));
  assert.equal(networkOf("2001:db8::1"), "2001:db8:0:0::/64");
});

// a pretend AI: each step is an answer, an error, or "stuck"
const fakeAI = (steps) => {
  const env = { calls: 0 };
  env.AI = {
    run: (model, input, { signal }) => {
      const step = steps[env.calls++];
      if (step === "stuck") return new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
      if (step instanceof Error) return Promise.reject(step);
      return Promise.resolve({ choices: [{ message: { content: step } }] });
    },
  };
  return env;
};

test("retries once when an answer gets stuck", async () => {
  const keepAlive = setTimeout(() => {}, 5000);
  const one = fakeAI(["stuck", "Try again."]);
  assert.equal(await ask(one, [], [20, 20]), "Try again.");
  const both = fakeAI(["stuck", "stuck", "no"]);
  await assert.rejects(ask(both, [], [20, 20]));
  assert.equal(both.calls, 2);
  clearTimeout(keepAlive);
});

test("doesn't retry other errors", async () => {
  const env = fakeAI([new Error("out of free usage"), "no"]);
  await assert.rejects(ask(env, [], [20, 20]), /out of free usage/);
  assert.equal(env.calls, 1);
});
