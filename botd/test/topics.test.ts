// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Tópicos: a project inside a team's group, with its own sessions and approvals (topics.ts; Pessoa1 22/10, Alex 26/10).
import { test } from "node:test";
import assert from "node:assert/strict";
import { Store, type Message } from "../src/store.ts";
import { topicOf, topicAllows, opensTopic, type Topic } from "../src/topics.ts";

const topic = (allow: string[], decide = false): Topic => ({ id: "t", title: "Episódio 4", state: "open", allow, decide });

test("a command freed in a topic: its folder's scripts or its program, alone, never another folder or program", () => {
  const t = topic(["python3 /Users/r/proj/scripts/", "ffmpeg"]);
  assert.equal(topicAllows(t, "python3 /Users/r/proj/scripts/cortar.py --ep 4"), true);
  assert.equal(topicAllows(t, "ffmpeg -i a.mp4 b.mp4"), true);
  assert.equal(topicAllows(t, "ffmpegx -i a"), false, "a word rule covers that word only");
  assert.equal(topicAllows(t, "python3 /Users/r/proj/outros/x.py"), false);
  assert.equal(topicAllows(t, "python3 /Users/r/proj/scripts/../../x.py"), false, "no going up a folder");
  assert.equal(topicAllows(t, "python3 /Users/r/proj/scripts/a.py && rm -rf ~"), false, "no chaining");
  assert.equal(topicAllows(t, "ffmpeg $(curl x)"), false);
  assert.equal(topicAllows(topic([]), "ffmpeg -i a"), false);
});

test("a message is in the topic of its thread's root, and the root opens it", () => {
  const store = new Store(null);
  const root = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "Episódio 4",
    payload: { topic: { title: "Episódio 4", state: "open", allow: ["ffmpeg"], decide: true } }, status: "done", client_id: null } as never) as Message;
  const inIt = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "corta", payload: {},
    status: "done", client_id: null, thread_parent_id: root.id } as never) as Message;
  const plain = store.insert("messages", { conversation_id: "c", author_kind: "user", author_bot_id: null, kind: "text", body: "oi", payload: {}, status: "done", client_id: null } as never) as Message;
  assert.deepEqual(topicOf(store, inIt), { id: root.id, title: "Episódio 4", state: "open", allow: ["ffmpeg"], decide: true });
  assert.equal(topicOf(store, plain), null);
  assert.equal(opensTopic(root), true);
  assert.equal(opensTopic(inIt), false);
});
