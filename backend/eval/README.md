# Ask Senior golden test set

A fixed list of questions with what a correct answer must (and must not) do, run through the real agent (tools + answer checker) against a fixed
fixture library (`fixture.js`: short test wording, **not** real statutes). Because the library never changes, a score is comparable from one run,
one model, or one rule change to the next.

```
npm run eval:chat                                  # stub model, no AWS. Must be 100%. CI runs this on every change.
npm run eval:chat -- --provider bedrock --min 90   # the real model. Run before switching Ask Senior on, and after any model or skill-rule change.
npm run eval:chat -- --only oldnew-ipc-302 --verbose   # one case, print the answer
```

The stub scoring 100% proves the **pipeline** (tools, the checker, "never guess"). It says nothing about the model. The real-model run is the
launch gate: watch the pass rate **and** "checker rescued N answers" (answers the model got wrong that the checker caught).

## A case (`golden/core.json`)
`id`, `category`, `question`, optional `entry` (`{type,id}`), `history`, `lang`, `only: "bedrock"` (needs a real model), and `expect`:
`status` · `intent` · `lang` · `toolsCalled` / `toolsNotCalled` · `cites` / `citesAny` / `citesNone` (source IDs) · `contains` / `notContains`
(regular expressions) · `notFound` (must say it could not find it). Every case also fails on unknown `[src:]` tags and on any answer the
checker had to cut.

## Growing the set
Every wrong answer a learner reports (CMS queue, "add to test set") becomes a case: copy the question, write what the right answer must cite,
add it to `core.json`, and make the fix. Add a trap to `fixture.js` only when a new kind of trap is needed; changing existing fixture text changes
every score, so do it deliberately.
