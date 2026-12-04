import {getFirestore} from "firebase-admin/firestore";
import {QueryDocumentSnapshot} from "@google-cloud/firestore";
import * as functions from "firebase-functions";
import {initializeApp} from "./common";
import {deleteBookAndRecords} from "./cleanUpUtils";

initializeApp();

const TWO_YEARS_MILLIS = 63072000000;

/**
 * Clean up inactive users that haven't logged-in within 2 years.
 */
export const cleanUpInactiveUsers = functions
    .scheduler
    // Schedule for the 1st day of every month
    // https://crontab.guru/#0_0_1_*_*
    .onSchedule({
      schedule: "0 0 1 * *",
      memory: "512MiB", // default 256 is not enough
    }, async () => {
      try {
        console.log("Clean up inactive users job has started!");

        const threshold = Date.now() - TWO_YEARS_MILLIS;
        const inactiveUsers = await getFirestore()
            .collection("users")
            .where("lastActiveOn", "<=", threshold)
            .get();

        const results = await Promise.all(inactiveUsers.docs
            // Keep the premium users permanently.
            .filter((doc) => doc.data().premium !== true)
            .map((doc) => cleanUpUser(doc, threshold)));

        const deletedCount = results.filter((deleted) => deleted).length;
        const keptCount = results.length - deletedCount;
        const premiumCount = inactiveUsers.size - results.length;

        console.log("Deleted " + deletedCount + " inactive users! " +
            premiumCount + " are premium users, " +
            keptCount + " own books shared with active members.");
      } catch (e) {
        console.log(e);
      }
    });

/**
 * Delete the books owned by the inactive user, except the ones that are
 * still used by an active member. The user is deleted only when none of
 * their books are kept, so the kept books are checked again next month.
 * @param {QueryDocumentSnapshot} user the inactive user.
 * @param {number} threshold users active at or before this time are inactive.
 * @return {Promise<boolean>} whether the user was deleted.
 */
async function cleanUpUser(
    user: QueryDocumentSnapshot,
    threshold: number
): Promise<boolean> {
  const ownedBooks = await getFirestore()
      .collection("books")
      .where("ownerId", "==", user.id)
      .get();

  let keptBooks = 0;
  for (const book of ownedBooks.docs) {
    if (await hasActiveAuthor(book, threshold)) {
      keptBooks++;
      console.log("Kept book " + book.id + " with active members");
    } else {
      await deleteBookAndRecords(book);
    }
  }

  if (keptBooks > 0) {
    return false;
  }

  await user.ref.delete();
  return true;
}

/**
 * Whether any author of the book is still active. An author is inactive when
 * their user doc is gone, or they were last active at or before the threshold.
 * An author without lastActiveOn counts as active, because the inactive user
 * query never matches them either.
 * @param {QueryDocumentSnapshot} book the book to check.
 * @param {number} threshold users active at or before this time are inactive.
 * @return {Promise<boolean>} whether the book has an active author.
 */
async function hasActiveAuthor(
    book: QueryDocumentSnapshot,
    threshold: number
): Promise<boolean> {
  const authorIds: string[] = book.data().authors ?? [];
  const authors = await Promise.all(authorIds.map((authorId) =>
    getFirestore().doc("users/" + authorId).get()
  ));

  return authors.some((author) => {
    if (!author.exists) {
      return false;
    }
    const lastActiveOn = author.get("lastActiveOn");
    return lastActiveOn == null || lastActiveOn > threshold;
  });
}
