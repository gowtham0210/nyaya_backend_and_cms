# Ask Senior: AI chatbot plan

Status: planning, nothing built yet. Last updated 2026-12-18. Diagram: `docs/ask-senior-architecture.html`.

Ask Senior is the study helper in the Nyaya Kural app. The app already has the chat screen and "Ask Senior" buttons on quiz
questions, law sections, judgments and news (`lib/features/chat/chat_widgets.dart`). Today it gives fixed keyword replies
(`SeniorBrain` in `lib/state/chat_state.dart`). This plan replaces those replies with real answers from Indian law.

**Main goal:** be exact about Indian law. Every legal point must come from a real source, every case reference must exist and
support the point, and every quotation must match the source word for word.

---

## 1. What we learned from research

| Finding | What it means for us | Source |
|---|---|---|
| General chatbots got 58–88% of specific legal questions wrong in Stanford tests | Never answer law from the model's memory | [Stanford HAI, 2024](https://hai.stanford.edu/news/hallucinating-law-legal-mistakes-large-language-models-are-pervasive) |
| Even paid legal tools that search their own databases first were wrong 17–34% of the time | Searching first is needed but not enough. We also need checks after the answer | [Stanford HAI](https://hai.stanford.edu/news/ai-trial-legal-models-hallucinate-1-out-6-queries), [paper](https://nlp.stanford.edu/~manning/papers/Magesh-Hallucination%E2%80%90Free-2025.pdf) |
| A common error: the law is described correctly, but the cited source does not say it ("misgrounded") | Checking that a case exists is not enough. Check that it supports the specific point | Same Stanford paper |
| Models confuse "right legal topic" with "this case supports this exact point" | A second model check helps but is not reliable alone. Keep human review and tests | [ICML 2026, "Is this Citation on Point?"](https://proceedings.mlr.press/v356/verma26a.html) |
| Indian courts are setting aside orders and sanctioning lawyers for fake AI-made citations. The Supreme Court reportedly called it misconduct and asked for zero tolerance (reported as 2026 INSC 668) | Learners may copy Senior's citations into exams and real work. A fake citation from Senior is a serious harm | [MediaNama](https://www.medianama.com/2026/07/223-10-cases-ai-hallucination-cases-in-indian-courts/), [LiveLaw](https://www.livelaw.in/articles/phantom-precedents-ai-generated-case-law-indian-courts-526665). Read the judgment text on the Supreme Court site before quoting it |
| One Supreme Court judgment can have several valid citations: SCC, AIR, SCR and the neutral citation ([Year] INSC [Number]) | Store every known citation of a judgment under one record, so any form can be checked | [iPleaders](https://blog.ipleaders.in/ai-hallucinated-case-law-fake-citations-india/), [Niyam](https://niyam.ai/blog/choosing-indian-case-law-search-engine) (vendor blog) |
| Statutes split by their own structure (section, sub-section) are found more reliably than fixed-size text pieces | Split acts by section and sub-section, never by length | [StrucChunk](https://arxiv.org/pdf/2610.26313), [metadata-enriched legal search](https://arxiv.org/html/2603.19251) |
| A frequent search error is a passage from the wrong document. Adding a short summary of the whole document to each piece reduces it | Every piece of a judgment carries the case name, court, date and a summary | [Towards Reliable Retrieval for Large Legal Datasets](https://arxiv.org/html/2510.06999v1) |
| Word search plus meaning search together work better than either alone | Use both, and combine the results | Same papers |
| For Indian Supreme Court judgments, knowing each paragraph's role (facts, arguments, the court's reasoning, the decision) improves answers | Label judgment paragraphs by role. Never present a lawyer's argument or a remark as the court's decision | [Rhetorical-role-aware search over Indian SC judgments](https://arxiv.org/html/2608.06828) |
| India Code is the official database of central and state acts in force | Official source for Bare Acts | [India Code](https://www.indiacode.nic.in/about.jsp?locale=en) |
| Nyaykosh (NeGD) says it publishes Indian laws as structured XML/JSON with open APIs | Possible clean source for acts. Not verified yet | [NeGD Nyaykosh](https://negd.gov.in/our_projects/nyaykosh-law-as-code/) |
| Indian Kanoon offers a paid, pay-per-call API for judgments | Possible source for judgments. Check its terms, including the attribution requirement | [API terms](https://api.indiankanoon.org/terms/), [documentation](https://api.indiankanoon.org/documentation/) |

---

## 2. Features

**MVP** = first release. **Next** = soon after. **Later** = when the basics work well.

### Asking and answering
| Feature | When |
|---|---|
| Ask any legal question; answer in simple words with sources | MVP |
| Tap a source to open that section or judgment in the app | MVP |
| Old-to-new law answers (IPC → BNS, CrPC → BNSS, Evidence Act → BSA) from our checked table | MVP |
| 2–3 follow-up suggestions after each answer | MVP |
| "Explain simpler", "Give an example" | MVP |
| Follow-up questions in the same conversation | MVP |
| Recent judgments: live search of trusted sites, clearly labelled | MVP |
| Compare two things (murder vs culpable homicide, bail vs anticipatory bail) | Next |
| Case summary on request: facts, issue, decision, why it matters | Next |
| Daily collection of new judgments into the library, with admin-checked summaries | Next |

### Linked to studying
| Feature | When |
|---|---|
| "Why is this answer right?" from a quiz question | MVP |
| Ask from a law section, judgment or news item | MVP |
| Explain my mistakes, from the learner's mistakes notebook | Next |
| Quiz me on this topic (counts for rewards) | Next |
| Turn an answer into flashcards | Next |
| Study plan for an exam date, from weak subjects | Later |
| Answer-writing practice with marks and feedback (Judiciary, AIBE) | Later |

### Language and access
| Feature | When |
|---|---|
| Hindi and English | MVP |
| More Indian languages | Later |
| Voice questions and spoken answers | Later |
| Photo of a textbook page or past paper | Later |

### Trust and safety
| Feature | When |
|---|---|
| Study help, not legal advice; personal cases get general information and "consult a lawyer" | MVP |
| "I could not find this in my sources" instead of guessing | MVP |
| Polite refusal of off-topic or harmful requests | MVP |
| Report a wrong answer (wrong law, outdated, misread) | MVP |
| Show which content version an answer used | Next |

### Limits and Pro
| Feature | When |
|---|---|
| Free daily question limit; Pro unlimited (as the Pro screen already promises) | MVP |
| "Limit reached" leads to the Pro screen | MVP |
| Daily spending limit for the whole service, with an off switch | MVP |
| Deeper answers for Pro | Later |

### Conversations
| Feature | When |
|---|---|
| Conversation history; delete my chats | MVP |
| Save an answer to the library | Next |
| Share an answer as a card | Later |

### Admin (CMS)
| Feature | When |
|---|---|
| Usage and cost per day, top topics | Next |
| Queue of reported answers | Next |
| Questions Senior could not answer (shows missing content) | Later |
| Edit Senior's rules without a release | Later |

---

## 3. Architecture (built to grow)

```
Flutter app ── question + what the learner is looking at ──▶ Backend chat service
                                                               │ 1. login, daily limit, spending limit
                                                               │ 2. identify the intent, then break the question into one-fact parts
                                                               │ 3. search the legal library  ◀── PostgreSQL
                                                               │ 4. Ergo writes the answer from the passages found
                                                               │ 5. check sources, quotes and numbers
                                                               │ 6. stream the answer, save it, log cost
Daily jobs: collect new acts and judgments → split → add details → prepare for search → admin review
```

### 3.0 Understanding the question

**Intent identification.** Each question is given one intent type, and its details are pulled out: act, section,
sub-section, citation, case name, court, date, state, old-law reference and language. Fixed rules find exact references
first (section numbers, INSC / SCR / SCC / AIR citations, IPC / CrPC / Evidence Act). Then Ergo returns the intent as JSON
that must match a fixed schema. Follow-ups ("and the punishment?") are rewritten into full questions.

| Intent | Example | Tools | Answer format |
|---|---|---|---|
| `explain_provision` | What does Section 103 BNS say? | get_section | explain |
| `old_to_new` | What replaced IPC 420? | old_to_new_law, get_section | explain, both sections named |
| `explain_concept` | What is anticipatory bail? | search_law, search_judgments | explain |
| `case_lookup` | What did the court hold in Shreya Singhal? | get_judgment | case summary |
| `recent_judgment` | Yesterday's Supreme Court judgment on bail | search_judgments, then web_search | case summary, "based on news" label |
| `compare` | Murder vs culpable homicide | get_section × 2 | comparison table |
| `procedure` | How is a Zero FIR filed? | search_law | numbered steps |
| `quiz_explanation` | Why is option B right? | learner_context, get_section | explain |
| `study_help` | Quiz me on bail | make_quiz (Next) | quiz |
| `personal_situation` | My landlord won't return my deposit | search_law | general information + "consult a lawyer" |
| `needs_clarification` | Is this bailable? (which offence, which state?) | none | one short question back |
| `off_topic`, `unsafe`, `rule_change_attempt` | Write my essay / ignore your rules | none | polite refusal |

The intent is saved with every answer, so the CMS can show which kinds of questions fail most.

**Atomic breakdown.** A question that asks several things is split into parts that each ask one fact. Each part gets its
own intent, sources and short answer. Parts that do not depend on each other run in parallel; the rest wait for the parts
they need. The final answer keeps each part's sources.

Example: "Is the punishment for murder under BNS the same as under IPC 302, and what did the Supreme Court say about the
death penalty in Bachan Singh?"

| Part | Intent | Tools | Depends on |
|---|---|---|---|
| P1 · Punishment for murder under BNS | explain_provision | old_to_new_law, get_section | none |
| P2 · Punishment under IPC 302 | explain_provision | get_section | none |
| P3 · Are they the same? | compare | none (uses P1, P2) | P1, P2 |
| P4 · Bachan Singh on the death penalty | case_lookup | get_judgment, search_judgments (decision paragraphs) | none |

The answer checker uses the same idea in reverse: it splits the final answer into atomic claims and checks each one
against its source, so one unsupported claim is removed without throwing away the rest.

### 3.1 Sources (official first)
| Content | Source | Notes |
|---|---|---|
| Central and state acts | India Code; Nyaykosh if its API is confirmed | Store the version and the date it came into force |
| Supreme Court and High Court judgments | Court websites; Indian Kanoon API | Check each source's terms before downloading automatically |
| Old-to-new law mapping | Our CMS table, checked by an admin | The most valuable safeguard for this app |
| News about recent judgments | LiveLaw, Bar & Bench (live search only) | Always labelled "based on news reports" |

### 3.2 The legal library (separate from the CMS document)
- **Acts:** one piece per section or sub-section, never split in the middle. Each piece stores the act, section number,
  heading, chapter, version, date in force, old-law equivalent, and whether it is repealed or amended.
- **Judgments:** pieces follow paragraph numbers. Each piece stores the case name, court, bench, date, **every known
  citation** (neutral, SCR, SCC, AIR), the paragraph number, its role (facts, argument, reasoning, decision), and a short
  summary of the whole case.
- **Status:** a judgment that has been overruled is marked and linked to the one that overruled it.

### 3.3 Search (two kinds, combined)
- **Exact first:** a section number, act name or citation ("Section 103 BNS", "2024 INSC 123") goes straight to that record.
- **Word search:** PostgreSQL full-text search (built in).
- **Meaning search:** pgvector plus an embeddings model on Amazon Bedrock. The current database image does not have
  pgvector, so it needs a database change.
- **Combine, then filter** by act, court, year and subject. Take the top 10–20 pieces, and include the parent section or
  judgment summary with each.
- Cost per question stays about the same whether the library has 7 acts or 700, because only the top pieces go to the model.

### 3.4 Answering
- **Model: Amazon Ergo 1.0 on Amazon Bedrock** (team decision, 2026-12-18). Open-weight, 1M-token context, called through
  the Bedrock Converse API from our backend. AWS keys live only in the server's settings.
- **Sources by passage ID.** Every tool result carries an ID per passage. Senior must tag each legal point with the ID it
  came from, for example `[src:bns-103]`, and the app turns these into tappable source chips. (Claude has a built-in
  citations feature for this; with Ergo our own IDs and the answer checker do the same job.)
- **Guardrails:** Bedrock Guardrails filters the question (topics, safety) and runs a grounding check on the answer
  against the passages.
- **Embeddings** for meaning search also come from Bedrock, so one provider covers everything.
- **Web search** for very recent judgments is our own `web_search` tool, calling a search service limited to trusted sites.
- The fixed rules for Senior are kept unchanged between requests, so they can be reused cheaply if Bedrock prompt caching
  supports Ergo.
- Answers stream word by word to the app.
- **To confirm before building:** Ergo's tool use, streaming and prompt caching on Bedrock; the Bedrock region (prefer
  India, Mumbai, for learners' personal data; the global model ID may process data in other regions); and Ergo's accuracy on
  Indian law with the golden test set. Ergo is described as built mainly for software and agent work, so the test set
  decides whether it is accurate enough.
- Sources on Ergo: [AWS: Amazon Ergo](https://aws.amazon.com/ergo), [AWS AI service card](https://docs.aws.amazon.com/ai/responsible-ai/amazon-ergo/overview.html), [TechCrunch](https://techcrunch.com/2026/12/01/amazon-releases-its-first-open-weight-model-ergo-to-protect-enterprise-exhaust/).

---

## 4. Precision rules for case references and quotations

These are hard rules. The checks in section 5 enforce them.

1. **No citation from memory.** Senior may only cite a section or case that is in the passages found for this question.
2. **One record per judgment, many citations.** A citation in an answer must match a stored citation of that judgment
   exactly (neutral, SCR, SCC or AIR). Otherwise it is removed.
3. **Show the official form.** Show the neutral citation when it exists, and others alongside it.
4. **Pinpoint.** Case points name the paragraph number; statute points name the section and sub-section.
5. **Quotations are word for word.** Every quoted passage must appear exactly in the source text. Otherwise it is removed
   or rewritten as an explanation without quotation marks.
6. **Decision versus remarks.** Only paragraphs labelled as the court's reasoning or decision may be presented as what the
   court held. Arguments and dissenting opinions are labelled as such.
7. **Old and new law.** Answers that touch IPC, CrPC or the Evidence Act name both the old and the new section, from the
   checked mapping table. Since BNS, BNSS and BSA replaced them from 1 July 2024, the answer says which law applies.
8. **Time.** Answers say "as of [content date]". An amended section uses the version in force. An overruled case is
   never presented as current law.
9. **Place.** If state law or a state amendment may differ, Senior asks which state, or says that it differs.
10. **Live sources are labelled.** Web results are marked "based on news reports" until the full judgment is in the library.

---

## 5. Safeguards against wrong answers

| Stage | Safeguard | When |
|---|---|---|
| Content | Official sources only; admin review of new summaries; overruled and amended status kept | MVP |
| Search | Exact match for numbers and citations; old-to-new table first; search tested on known questions | MVP |
| Answering | Answer only from given passages; every point sourced; "not found" instead of a guess; ask when unclear | MVP |
| After answering | **Citation check:** each cited section or case exists in the library and the number matches | MVP |
| After answering | **Quote check:** each quotation appears word for word in its source | MVP |
| After answering | **Claim-by-claim checks:** the answer is split into atomic claims; each is checked on its own | MVP |
| After answering | **Number check:** punishments, fines, years and section numbers match the source text | MVP |
| After answering | **Support check:** Bedrock Guardrails' grounding check (or a second Ergo call) checks that each source supports its claim. Weak answers are retried or marked "please check the source" | Next |
| App | Tap any source to open it; content date shown; report a wrong answer; short notice on first use | MVP |
| People | Reported answers are fixed by an admin and added to the test set; a lawyer or law teacher reviews a monthly sample | Next |

When a check fails, the answer is retried once with the problem named. If it fails again, the learner gets the
safe version: the parts that passed, plus "I could not confirm the rest; please check the source".

---

## 6. Testing and monitoring

- **Test set:** 100–200 questions checked by someone with legal knowledge. Each has the expected section or case and the
  key facts. It includes known traps: IPC vs BNS, overruled cases, state differences, sections that do not exist,
  invented case names, and questions outside the library.
- **Run it** before every change to Senior's rules, the model, the search or the library splitting.
- **Measure:**
  - Search finds the right source in the top 10
  - Every citation exists
  - Every citation supports its claim
  - Quotations match exactly
  - "Not found" is used correctly
  - Wrong-answer reports per 100 answers
- **Release rule:** no citation that does not exist and no wrong quotation in the test set. Everything else must not get worse.

---

## 7. Safety, privacy and terms

- Senior is a study tool. It gives legal information, not legal advice, and says so for personal situations.
- Learners may type personal details. Keep conversations only as long as needed (proposal: 90 days), let learners delete
  them, and follow India's Digital Personal Data Protection Act.
- Download content automatically only where the source's terms allow it, and show attribution where required.
- Spending: daily limit per user and for the whole service, with an off switch.

---

## 8. Decisions still open

1. ~~Model and provider~~ Decided: Amazon Ergo 1.0 on Amazon Bedrock. Still open: AWS account and region.
2. Web search service for recent judgments.
3. Which content Senior should eventually cover: full Bare Acts, Supreme Court only or High Courts too, PDFs?
4. Judgment source: court websites, Indian Kanoon API, or both?
5. Free daily limit (proposal: 5 questions) and daily spending limit.
6. Who checks the test set and the monthly sample (a lawyer or law teacher)?
7. Conversation retention period (proposal: 90 days).

---

## Sources

- Stanford HAI: [Hallucinating law](https://hai.stanford.edu/news/hallucinating-law-legal-mistakes-large-language-models-are-pervasive), [AI on trial](https://hai.stanford.edu/news/ai-trial-legal-models-hallucinate-1-out-6-queries), [paper](https://nlp.stanford.edu/~manning/papers/Magesh-Hallucination%E2%80%90Free-2025.pdf)
- [Is this Citation on Point? (ICML 2026)](https://proceedings.mlr.press/v356/verma26a.html)
- [Rhetorical-role-aware search over Indian Supreme Court judgments](https://arxiv.org/html/2608.06828)
- [StrucChunk: structure-aware search for legal documents](https://arxiv.org/pdf/2610.26313)
- [Metadata-enriched legal search](https://arxiv.org/html/2603.19251)
- [Towards reliable search for large legal datasets](https://arxiv.org/html/2510.06999v1)
- [MediaNama: AI hallucination cases in Indian courts](https://www.medianama.com/2026/07/223-10-cases-ai-hallucination-cases-in-indian-courts/)
- [LiveLaw: Phantom precedents](https://www.livelaw.in/articles/phantom-precedents-ai-generated-case-law-indian-courts-526665)
- [iPleaders: AI-hallucinated case law in India](https://blog.ipleaders.in/ai-hallucinated-case-law-fake-citations-india/)
- [Niyam: choosing an Indian case-law search engine](https://niyam.ai/blog/choosing-indian-case-law-search-engine) (vendor blog)
- [India Code](https://www.indiacode.nic.in/about.jsp?locale=en), [NeGD Nyaykosh](https://negd.gov.in/our_projects/nyaykosh-law-as-code/)
- Indian Kanoon API: [terms](https://api.indiankanoon.org/terms/), [documentation](https://api.indiankanoon.org/documentation/)

Some sources are vendor blogs or new research papers. Check the key claims, especially court rulings, against the original
judgment text before relying on them.
