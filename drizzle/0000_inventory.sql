CREATE TABLE inventory (
  household INTEGER PRIMARY KEY CHECK (household BETWEEN 1 AND 3),
  revision INTEGER NOT NULL DEFAULT 0,
  items TEXT NOT NULL DEFAULT '[]'
);
--> statement-breakpoint
INSERT INTO inventory (household) VALUES (1), (2), (3);
