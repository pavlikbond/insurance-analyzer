-- Password accounts now need a confirmed email to sign in (T31). Sign out the ones that never confirmed, so that
-- they do it at their next sign-in. No account or data is removed.
DELETE FROM "session" USING "user" WHERE "session"."user_id" = "user"."id" AND NOT "user"."email_verified";
