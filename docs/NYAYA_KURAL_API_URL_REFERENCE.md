# Nyaya Kural API URL Reference

## Health APIs

```bash
curl -X GET "http://localhost:5000/api/v1/health"
```

## Learning APIs

```bash
curl -X GET "http://localhost:5000/api/v1/goals"
curl -X GET "http://localhost:5000/api/v1/subjects"
curl -X GET "http://localhost:5000/api/v1/subjects/{id}"
curl -X GET "http://localhost:5000/api/v1/chapters"
curl -X GET "http://localhost:5000/api/v1/chapters/{id}"
curl -X GET "http://localhost:5000/api/v1/lessons/{id}"
curl -X GET "http://localhost:5000/api/v1/flashcards"
curl -X GET "http://localhost:5000/api/v1/old-new"
curl -X GET "http://localhost:5000/api/v1/tips"
curl -X GET "http://localhost:5000/api/v1/tips/{id}"
```

## Laws APIs

```bash
curl -X GET "http://localhost:5000/api/v1/laws"
curl -X GET "http://localhost:5000/api/v1/laws/{actId}"
curl -X GET "http://localhost:5000/api/v1/laws/{actId}/sections"
curl -X GET "http://localhost:5000/api/v1/laws/{actId}/sections/{sectionId}"
```

## Discover APIs

```bash
curl -X GET "http://localhost:5000/api/v1/feed"
curl -X GET "http://localhost:5000/api/v1/feed/{id}"
curl -X GET "http://localhost:5000/api/v1/judgments"
curl -X GET "http://localhost:5000/api/v1/judgments/today"
curl -X GET "http://localhost:5000/api/v1/judgments/{id}"
curl -X GET "http://localhost:5000/api/v1/rights-packs"
curl -X GET "http://localhost:5000/api/v1/rights-packs/{id}"
curl -X GET "http://localhost:5000/api/v1/case-stories"
curl -X GET "http://localhost:5000/api/v1/maxims"
```

## Search APIs

```bash
curl -X GET "http://localhost:5000/api/v1/search"
```

## Account APIs

```bash
curl -X GET "http://localhost:5000/api/v1/me/account"
curl -X POST "http://localhost:5000/api/v1/me/deactivate"
curl -X POST "http://localhost:5000/api/v1/me/reactivate"
curl -X DELETE "http://localhost:5000/api/v1/me"
```

## Profile APIs

```bash
curl -X GET "http://localhost:5000/api/v1/me"
curl -X PATCH "http://localhost:5000/api/v1/me"
```

## Settings APIs

```bash
curl -X GET "http://localhost:5000/api/v1/me/settings"
curl -X PATCH "http://localhost:5000/api/v1/me/settings"
```

## Saved Content APIs

```bash
curl -X GET "http://localhost:5000/api/v1/me/library"
curl -X GET "http://localhost:5000/api/v1/me/saved"
curl -X PUT "http://localhost:5000/api/v1/me/saved/{type}/{id}"
curl -X DELETE "http://localhost:5000/api/v1/me/saved/{type}/{id}"
curl -X GET "http://localhost:5000/api/v1/me/read"
curl -X POST "http://localhost:5000/api/v1/me/read/bulk"
curl -X PUT "http://localhost:5000/api/v1/me/read/{type}/{id}"
curl -X DELETE "http://localhost:5000/api/v1/me/read/{type}/{id}"
```

## Quiz APIs

```bash
curl -X GET "http://localhost:5000/api/v1/quizzes/daily"
curl -X POST "http://localhost:5000/api/v1/quiz-sessions"
curl -X GET "http://localhost:5000/api/v1/quiz-sessions/{id}"
curl -X GET "http://localhost:5000/api/v1/quiz-sessions/{id}/questions"
curl -X POST "http://localhost:5000/api/v1/quiz-sessions/{id}/answers"
curl -X POST "http://localhost:5000/api/v1/quiz-sessions/{id}/complete"
curl -X GET "http://localhost:5000/api/v1/quiz-sessions/{id}/result"
curl -X GET "http://localhost:5000/api/v1/me/quiz-sessions"
curl -X GET "http://localhost:5000/api/v1/me/quiz-stats"
```

## Rewards APIs

```bash
curl -X GET "http://localhost:5000/api/v1/me/rewards"
curl -X GET "http://localhost:5000/api/v1/me/streak"
curl -X GET "http://localhost:5000/api/v1/me/achievements"
curl -X GET "http://localhost:5000/api/v1/achievements"
```

## Exam APIs

```bash
curl -X GET "http://localhost:5000/api/v1/exams"
curl -X GET "http://localhost:5000/api/v1/exams/kinds"
curl -X GET "http://localhost:5000/api/v1/exams/{id}"
curl -X POST "http://localhost:5000/api/v1/exams/{id}/attempts"
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{id}"
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{id}/questions"
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{id}/questions/{questionId}"
curl -X PUT "http://localhost:5000/api/v1/exam-attempts/{id}/answers"
curl -X PUT "http://localhost:5000/api/v1/exam-attempts/{id}/answers/{questionId}"
curl -X POST "http://localhost:5000/api/v1/exam-attempts/{id}/submit"
curl -X GET "http://localhost:5000/api/v1/exam-attempts/{id}/result"
curl -X GET "http://localhost:5000/api/v1/me/exam-attempts"
curl -X GET "http://localhost:5000/api/v1/me/exam-stats"
```

## Leaderboard APIs

```bash
curl -X GET "http://localhost:5000/api/v1/leaderboards/{period}"
curl -X GET "http://localhost:5000/api/v1/leaderboards/league/{tier}"
```

## League APIs

```bash
curl -X GET "http://localhost:5000/api/v1/leagues"
curl -X GET "http://localhost:5000/api/v1/leagues/seasons"
curl -X GET "http://localhost:5000/api/v1/leagues/seasons/{id}/standings"
curl -X GET "http://localhost:5000/api/v1/leagues/{tier}"
curl -X GET "http://localhost:5000/api/v1/leagues/{tier}/members"
curl -X GET "http://localhost:5000/api/v1/me/league"
curl -X GET "http://localhost:5000/api/v1/me/league/history"
curl -X POST "http://localhost:5000/api/v1/admin/league/seasons/close-due"
```

## Battle APIs

```bash
curl -X GET "http://localhost:5000/api/v1/battles/topics"
curl -X GET "http://localhost:5000/api/v1/battles"
curl -X POST "http://localhost:5000/api/v1/battles"
curl -X GET "http://localhost:5000/api/v1/battles/{id}"
curl -X POST "http://localhost:5000/api/v1/battles/{id}/join"
curl -X POST "http://localhost:5000/api/v1/battles/{id}/cancel"
curl -X GET "http://localhost:5000/api/v1/battles/{id}/question"
curl -X POST "http://localhost:5000/api/v1/battles/{id}/answers"
curl -X POST "http://localhost:5000/api/v1/battles/{id}/complete"
curl -X GET "http://localhost:5000/api/v1/battles/{id}/result"
curl -X GET "http://localhost:5000/api/v1/me/battles"
curl -X GET "http://localhost:5000/api/v1/me/battle-stats"
```
