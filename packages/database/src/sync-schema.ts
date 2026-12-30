// Additive tables keep older readers compatible with SQLite v2.
export const syncSchema = `
CREATE TABLE IF NOT EXISTS feed_sync (
 feed_id integer NOT NULL, actor integer NOT NULL, request_id text NOT NULL,
 started text NOT NULL, finished text, payload text NOT NULL,
 PRIMARY KEY(feed_id,actor,request_id)
);
CREATE INDEX IF NOT EXISTS feed_sync_latest ON feed_sync(feed_id,started DESC);
CREATE INDEX IF NOT EXISTS feed_sync_expiry ON feed_sync(finished);
CREATE TABLE IF NOT EXISTS feed_success(feed_id integer PRIMARY KEY, stamp text NOT NULL);
`;
