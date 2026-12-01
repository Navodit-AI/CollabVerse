import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

// In-memory stand-in for the Prisma client, covering only what deleteComment uses.
const ids = { owner: "a".repeat(24), author: "b".repeat(24), stranger: "c".repeat(24), post: "d".repeat(24), comment: "e".repeat(24) };
let comments = [];

const fakePrisma = {
  comment: {
    findUnique: async ({ where, include }) => {
      const c = comments.find((x) => x.id === where.id);
      if (!c) return null;
      return include?.post ? { ...c, post: { authorId: ids.owner } } : c;
    },
    delete: async ({ where }) => {
      comments = comments.filter((x) => x.id !== where.id);
    },
  },
};

mock.module("../src/utils/prisma.js", { defaultExport: fakePrisma });
const { deleteComment } = await import("../src/controllers/commentController.js");

const call = async (userId, id = ids.comment) => {
  let status = 200;
  let body;
  const res = {
    status(code) { status = code; return this; },
    json(data) { body = data; return this; },
  };
  await deleteComment({ user: { id: userId }, params: { id } }, res);
  return { status, body };
};

beforeEach(() => {
  comments = [{ id: ids.comment, authorId: ids.author, postId: ids.post, content: "hi" }];
});

test("the comment's author can delete it", async () => {
  assert.equal((await call(ids.author)).status, 200);
  assert.equal(comments.length, 0);
});

test("the project owner can remove someone else's comment", async () => {
  assert.equal((await call(ids.owner)).status, 200);
  assert.equal(comments.length, 0);
});

test("anyone else is refused", async () => {
  assert.equal((await call(ids.stranger)).status, 403);
  assert.equal(comments.length, 1);
});

test("bad and unknown IDs", async () => {
  assert.equal((await call(ids.author, "nope")).status, 400);
  assert.equal((await call(ids.author, "f".repeat(24))).status, 404);
});
