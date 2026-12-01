import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import bcrypt from "bcryptjs";

// In-memory stand-in for the Prisma client, covering only what deleteAccount uses.
const me = "a".repeat(24);
const other = "b".repeat(24);
const myPost = "1".repeat(24);
const theirPost = "2".repeat(24);
const hash = await bcrypt.hash("right-password", 4);
let db;

// Supports the where shapes the controller sends: { field: value }, { field: { in: [...] } } and OR.
const matches = (row, where) =>
  Object.entries(where).every(([k, v]) =>
    k === "OR" ? v.some((w) => matches(row, w)) : v && typeof v === "object" && "in" in v ? v.in.includes(row[k]) : row[k] === v,
  );
const table = (name) => ({
  findMany: async ({ where }) => db[name].filter((r) => matches(r, where)),
  deleteMany: async ({ where }) => {
    const before = db[name].length;
    db[name] = db[name].filter((r) => !matches(r, where));
    return { count: before - db[name].length };
  },
});

const fakePrisma = {
  user: {
    findUnique: async ({ where }) => db.users.find((u) => u.id === where.id) ?? null,
    delete: async ({ where }) => {
      db.users = db.users.filter((u) => u.id !== where.id);
    },
  },
  post: table("posts"),
  comment: table("comments"),
  like: table("likes"),
  joinRequest: table("requests"),
  $transaction: async (ops) => Promise.all(ops),
};

mock.module("../src/utils/prisma.js", { defaultExport: fakePrisma });
const { deleteAccount } = await import("../src/controllers/userController.js");

const call = async (body) => {
  let status = 200;
  let payload;
  const res = {
    status(code) { status = code; return this; },
    json(data) { payload = data; return this; },
  };
  await deleteAccount({ user: { id: me }, body }, res);
  return { status, body: payload };
};

beforeEach(() => {
  db = {
    users: [{ id: me, password: hash }, { id: other, password: hash }],
    posts: [{ id: myPost, authorId: me }, { id: theirPost, authorId: other }],
    comments: [
      { id: "c1", authorId: other, postId: myPost }, // on my project → goes
      { id: "c2", authorId: me, postId: theirPost }, // mine elsewhere → goes
      { id: "c3", authorId: other, postId: theirPost }, // unrelated → stays
    ],
    likes: [
      { id: "l1", authorId: other, postId: myPost },
      { id: "l2", authorId: me, postId: theirPost },
      { id: "l3", authorId: other, postId: theirPost },
    ],
    requests: [
      { id: "r1", userId: other, postId: myPost },
      { id: "r2", userId: me, postId: theirPost },
    ],
  };
});

test("needs the right password", async () => {
  assert.equal((await call({})).status, 400);
  assert.equal((await call({ password: "wrong" })).status, 403); // 403, not 401: not a dead session
  assert.equal(db.users.length, 2);
});

test("removes the account, its projects and everything it touched; leaves others alone", async () => {
  const r = await call({ password: "right-password" });
  assert.equal(r.status, 200);
  assert.deepEqual(db.users.map((u) => u.id), [other]);
  assert.deepEqual(db.posts.map((p) => p.id), [theirPost]);
  assert.deepEqual(db.comments.map((c) => c.id), ["c3"]);
  assert.deepEqual(db.likes.map((l) => l.id), ["l3"]);
  assert.deepEqual(db.requests, []);
});
