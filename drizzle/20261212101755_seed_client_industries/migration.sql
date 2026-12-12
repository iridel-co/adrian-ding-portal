-- Seed the client logo groups. An active group with the same name is kept as it is.
INSERT INTO "taxonomy_term" ("kind", "name", "position")
SELECT 'client_industry', groups.name, groups.position
FROM (VALUES
	('Multi-nationals', 0),
	('Mega-corporations', 1),
	('Finance', 2),
	('Real Estate Development', 3),
	('Hotels & Resorts', 4),
	('Food & Retail', 5),
	('SMEs & Family Businesses', 6),
	('Schools & Universities', 7),
	('Associations', 8)
) AS groups(name, position)
WHERE NOT EXISTS (
	SELECT 1 FROM "taxonomy_term" existing
	WHERE existing."kind" = 'client_industry'
		AND existing."archived_at" IS NULL
		AND lower(existing."name") = lower(groups.name)
);
