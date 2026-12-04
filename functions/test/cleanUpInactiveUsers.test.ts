import {db, resetFakeAdmin, seed, store, storedPaths} from "./helpers/fakeAdmin";
import {silenceConsole} from "./helpers/silenceConsole";
import {cleanUpInactiveUsers} from "../src/cleanUpInactiveUsers";

/* eslint-disable @typescript-eslint/no-explicit-any */

const NOW = 1_700_000_000_000;
const TWO_YEARS = 63072000000;
const run = () => cleanUpInactiveUsers.run({} as any);

let logSpy: jest.SpyInstance;

beforeEach(() => {
  resetFakeAdmin();
  logSpy = silenceConsole().log;
  jest.spyOn(Date, "now").mockReturnValue(NOW);
});

it("deletes users inactive for two years and the books they own", async () => {
  seed({
    "users/inactive": {lastActiveOn: NOW - TWO_YEARS - 1},
    "users/boundary": {lastActiveOn: NOW - TWO_YEARS},
    "users/premium": {lastActiveOn: NOW - TWO_YEARS - 1, premium: true},
    "users/active": {lastActiveOn: NOW - TWO_YEARS + 1},
    "users/neverSeen": {},
    "books/b1": {ownerId: "inactive"},
    "books/b1/records/r1": {},
    "books/b2": {ownerId: "premium"},
    "books/b2/records/r2": {},
    "books/b3": {ownerId: "active"},
  });

  await run();

  expect(storedPaths()).toEqual([
    "books/b2",
    "books/b2/records/r2",
    "books/b3",
    "users/active",
    "users/neverSeen",
    "users/premium",
  ]);
  expect(logSpy).toHaveBeenCalledWith(
      "Deleted 2 inactive users! 1 are premium users, 0 own books shared with active members."
  );
});

describe("books shared with other members", () => {
  const INACTIVE = NOW - TWO_YEARS;
  const ACTIVE = NOW - TWO_YEARS + 1;

  it("keeps a book with an active member, and its inactive owner", async () => {
    seed({
      "users/owner": {lastActiveOn: INACTIVE},
      "users/member": {lastActiveOn: ACTIVE},
      "books/shared": {ownerId: "owner", authors: ["owner", "member"]},
      "books/shared/records/r1": {},
      "books/solo": {ownerId: "owner", authors: ["owner"]},
      "books/solo/records/r2": {},
    });

    await run();

    expect(storedPaths()).toEqual([
      "books/shared",
      "books/shared/records/r1",
      "users/member",
      "users/owner",
    ]);
    expect(logSpy).toHaveBeenCalledWith(
        "Deleted 0 inactive users! 0 are premium users, 1 own books shared with active members."
    );
  });

  it("deletes a book when every member is inactive or gone", async () => {
    seed({
      "users/owner": {lastActiveOn: INACTIVE},
      "users/member": {lastActiveOn: INACTIVE},
      "books/shared": {ownerId: "owner", authors: ["owner", "member", "deletedUser"]},
      "books/shared/records/r1": {},
    });

    await run();

    expect(storedPaths()).toEqual([]);
  });

  it("treats a member without lastActiveOn as active", async () => {
    seed({
      "users/owner": {lastActiveOn: INACTIVE},
      "users/member": {},
      "books/shared": {ownerId: "owner", authors: ["owner", "member"]},
    });

    await run();

    expect(storedPaths()).toEqual(["books/shared", "users/member", "users/owner"]);
  });

  it("deletes the inactive owner once the active members become inactive", async () => {
    seed({
      "users/owner": {lastActiveOn: INACTIVE},
      "users/member": {lastActiveOn: ACTIVE},
      "books/shared": {ownerId: "owner", authors: ["owner", "member"]},
    });

    await run();
    expect(storedPaths()).toContain("users/owner");

    store.set("users/member", {lastActiveOn: INACTIVE});
    await run();

    expect(storedPaths()).toEqual([]);
  });
});

it("keeps users whose premium flag is not strictly true", async () => {
  seed({"users/u1": {lastActiveOn: 0, premium: "true"}});

  await run();

  expect(storedPaths()).toEqual([]);
});

it("logs and swallows Firestore errors", async () => {
  const error = new Error("firestore down");
  jest.spyOn(db, "collection").mockImplementationOnce(() => {
    throw error;
  });

  await expect(run()).resolves.toBeUndefined();
  expect(logSpy).toHaveBeenCalledWith(error);
});
