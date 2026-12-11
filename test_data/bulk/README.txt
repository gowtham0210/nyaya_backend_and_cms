Bulk upload test files (CMS -> section -> Bulk upload -> Choose .xlsx file).
Rule: a row is removed when 2+ key fields match an existing item or an earlier row.

File                        New  Removed  Problem rows
questions-test.xlsx          3     2        1  (row 4 kept: only the question text matches)
flashcards-test.xlsx         1     3        1
daily-tips-test.xlsx         1     2        1
old-new-law-test.xlsx        1     3        1
law-sections-test.xlsx       1     3        1  (uses the first act in the Laws library)
judgments-test.xlsx          1     2        1
updates-test.xlsx            1     2        1
daily-quizzes-test.xlsx      1     2        2
battle-opponents-test.xlsx   1     3        1
weekly-league-test.xlsx      1     2        1
mock-test-test.xlsx          1 exam, 4 questions (1 new in bank), 2 duplicate question rows reused
  -> upload mock-test-test.xlsx a second time: the whole exam is removed as a duplicate.
Run on the built-in content (fresh CMS). Upload a file twice to see everything removed.
