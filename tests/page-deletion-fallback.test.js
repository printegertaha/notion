import test from "node:test";
import assert from "node:assert/strict";
import {
  isRouteAffectedByDeletedPages,
  pickFallbackPageId,
} from "../lib/pages/tree.js";

test("pickFallbackPageId returns null when no other active standalone pages exist", () => {
  const pages = [
    {
      id: "p1",
      deletedAt: "2026-12-04T12:00:00.000Z",
      databaseId: null,
      updatedAt: "2026-12-04T12:00:00.000Z",
    },
    {
      id: "p2",
      deletedAt: null,
      databaseId: "db1", // database record row, not a standalone page
      updatedAt: "2026-12-04T12:05:00.000Z",
    },
  ];

  assert.equal(pickFallbackPageId(pages, [], ["p1"]), null);
});

test("pickFallbackPageId chooses the most recently visited or updated active page", () => {
  const pages = [
    {
      id: "older",
      deletedAt: null,
      databaseId: null,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    {
      id: "recently-visited",
      deletedAt: null,
      databaseId: null,
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
    },
    {
      id: "deleted-now",
      deletedAt: "2026-12-04T14:00:00.000Z",
      databaseId: null,
      createdAt: "2026-12-04T13:00:00.000Z",
      updatedAt: "2026-12-04T14:00:00.000Z",
    },
  ];
  const recentPages = [
    { pageId: "deleted-now", visitedAt: Date.parse("2026-12-04T14:00:00.000Z") },
    { pageId: "recently-visited", visitedAt: Date.parse("2026-12-04T13:30:00.000Z") },
  ];

  assert.equal(pickFallbackPageId(pages, recentPages, ["deleted-now"]), "recently-visited");
});

test("pickFallbackPageId prefers newly updated page over older visited page and respects excludedPageIds", () => {
  const pages = [
    {
      id: "p1",
      deletedAt: null,
      databaseId: null,
      createdAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    },
    {
      id: "p2",
      deletedAt: null,
      databaseId: null,
      createdAt: "2026-12-04T15:00:00.000Z",
      updatedAt: "2026-12-04T15:00:00.000Z",
    },
    {
      id: "p3",
      deletedAt: null,
      databaseId: null,
      createdAt: "2026-12-04T16:00:00.000Z",
      updatedAt: "2026-12-04T16:00:00.000Z",
    },
  ];
  const recentPages = [
    { pageId: "p1", visitedAt: Date.parse("2026-12-03T10:00:00.000Z") },
  ];

  assert.equal(pickFallbackPageId(pages, recentPages, ["p3"]), "p2");
});

test("isRouteAffectedByDeletedPages matches direct page and deleted subtree children", () => {
  assert.equal(isRouteAffectedByDeletedPages("/page/parent-1", ["parent-1", "child-2"]), true);
  assert.equal(isRouteAffectedByDeletedPages("/page/child-2/", ["parent-1", "child-2"]), true);
  assert.equal(isRouteAffectedByDeletedPages("/page/other-3", ["parent-1", "child-2"]), false);
  assert.equal(isRouteAffectedByDeletedPages("/", ["parent-1"]), false);
});
