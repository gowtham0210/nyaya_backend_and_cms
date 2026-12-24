# Skill package changelog
Every change is run against the golden test set (backend/tests/golden) before release.
- 0.1.0 First version from docs/ASK_SENIOR_CHATBOT_PLAN.md.
- 0.1.1 Tuned on the first real-model run (55%): every sentence needs its own tag; the system adds the "As of" date; personal situations always say "consult a lawyer"; non-law questions are refused in code before the model.
