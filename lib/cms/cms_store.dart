import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/cms_data.dart';
import '../data/models/arena.dart';
import '../data/models/discover.dart';
import '../data/models/exam.dart';
import '../data/models/laws.dart';
import '../data/models/learning.dart';
import '../data/models/user.dart';
import '../data/remote/cms_remote.dart';
import '../state/app_state.dart';

const _prefsKey = 'cms_data_v1';

String newId(String prefix) => '$prefix-${DateTime.now().microsecondsSinceEpoch.toRadixString(36)}';

final cmsStoreProvider = NotifierProvider<CmsStore, CmsData>(CmsStore.new);

enum SyncState { connecting, synced, saving, offline }

final cmsSyncProvider = NotifierProvider<CmsSync, SyncState>(CmsSync.new);

class CmsSync extends Notifier<SyncState> {
  @override
  SyncState build() => SyncState.connecting;
  void set(SyncState s) => state = s;
}

class CmsStore extends Notifier<CmsData> {
  static const _remote = CmsRemote();

  @override
  CmsData build() {
    // Pull the server copy once the first frame is up.
    Future.microtask(_pull);
    final content = ref.read(contentProvider);
    final raw = ref.read(prefsProvider).getString(_prefsKey);
    if (raw != null) {
      try {
        return _withDefaults(CmsData.fromJson(jsonDecode(raw) as Map<String, dynamic>, content.subjects));
      } catch (_) {
        // Corrupt save: fall back to the seed content.
      }
    }
    return _seed();
  }

  /// Server copy wins. If the server is reachable but empty, seed it with ours.
  Future<void> _pull() async {
    final sync = ref.read(cmsSyncProvider.notifier);
    final r = await _remote.fetchFull();
    if (!ref.mounted) return;
    if (!r.reachable) return sync.set(SyncState.offline);
    if (r.data == null) return _push();
    try {
      final loaded = CmsData.fromJson(r.data!, state.subjects);
      state = _withDefaults(loaded);
      // Server is missing data sets the CMS has since gained: publish the defaults.
      final missing = !loaded.hasFeed || !loaded.hasExams || !loaded.hasOpponents || !loaded.hasLeague || !loaded.hasUser || !loaded.hasJudgments || !loaded.hasDailyQuizzes;
      if (missing) _push();
      ref.read(prefsProvider).setString(_prefsKey, jsonEncode(state.toJson()));
      sync.set(SyncState.synced);
    } catch (_) {
      sync.set(SyncState.offline);
    }
  }

  Future<void> _push() async {
    final sync = ref.read(cmsSyncProvider.notifier);
    sync.set(SyncState.saving);
    final ok = await _remote.push(state.toJson());
    if (ref.mounted) sync.set(ok ? SyncState.synced : SyncState.offline);
  }

  /// Content saved before daily quizzes existed gets the built-in default.
  CmsData _withDefaults(CmsData d) {
    final c = ref.read(contentProvider);
    var x = d;
    if (!x.hasDailyQuizzes) x = x.copyWith(dailyQuizzes: c.dailyQuizzes);
    if (!x.hasJudgments) x = x.copyWith(judgments: c.judgments, featuredJudgmentId: c.featuredJudgmentId);
    if (!x.hasFeed) x = x.copyWith(feed: c.feed);
    if (!x.hasExams) x = x.copyWith(exams: c.exams);
    if (!x.hasOpponents) x = x.copyWith(opponents: c.opponents);
    if (!x.hasLeague) x = x.copyWith(league: [for (final e in c.league) if (!e.you) e]);
    if (!x.hasUser || x.user == null) x = x.copyWith(user: c.user);
    return x;
  }

  CmsData _seed() {
    final c = ref.read(contentProvider);
    return CmsData(
      subjects: c.subjects,
      questions: List.of(c.questions),
      flashcards: List.of(c.flashcards),
      tips: List.of(c.tips),
      oldNew: List.of(c.oldNew),
      acts: List.of(c.acts),
      dailyQuizzes: List.of(c.dailyQuizzes),
      judgments: List.of(c.judgments),
      featuredJudgmentId: c.featuredJudgmentId,
      feed: List.of(c.feed),
      exams: List.of(c.exams),
      opponents: List.of(c.opponents),
      league: [for (final e in c.league) if (!e.you) e],
      user: c.user,
    );
  }

  void _set(CmsData d) {
    state = d;
    ref.read(prefsProvider).setString(_prefsKey, jsonEncode(d.toJson()));
    _push();
  }

  static List<T> _upsert<T>(List<T> list, T item, String Function(T) id) {
    final i = list.indexWhere((e) => id(e) == id(item));
    if (i < 0) return [item, ...list];
    final copy = [...list];
    copy[i] = item;
    return copy;
  }

  void saveQuestion(Question q) => _set(state.copyWith(questions: _upsert(state.questions, q, (e) => e.id)));
  /// Adds new questions and replaces existing ones with the same id.
  void saveQuestions(List<Question> qs) {
    var list = state.questions;
    for (final q in qs) {
      list = _upsert(list, q, (e) => e.id);
    }
    _set(state.copyWith(questions: list));
  }

  /// Adds the exam's new questions to the bank and the exam itself.
  void importExam(MockExam e, List<Question> newQuestions) {
    var list = state.questions;
    for (final q in newQuestions) {
      list = _upsert(list, q, (x) => x.id);
    }
    _set(state.copyWith(questions: list, exams: _upsert(state.exams, e, (x) => x.id)));
  }

  void deleteQuestion(String id) => _set(state.copyWith(questions: [for (final q in state.questions) if (q.id != id) q]));

  void saveFlashcard(Flashcard f) => _set(state.copyWith(flashcards: _upsert(state.flashcards, f, (e) => e.id)));
  void deleteFlashcard(String id) => _set(state.copyWith(flashcards: [for (final f in state.flashcards) if (f.id != id) f]));

  void saveTip(Tip t) => _set(state.copyWith(tips: _upsert(state.tips, t, (e) => e.id)));
  void deleteTip(String id) => _set(state.copyWith(tips: [for (final t in state.tips) if (t.id != id) t]));

  /// [OldNew] has no id, so it is replaced by identity.
  void saveOldNew(OldNew item, {OldNew? replacing}) {
    final list = [...state.oldNew];
    final i = replacing == null ? -1 : list.indexOf(replacing);
    if (i < 0) {
      list.insert(0, item);
    } else {
      list[i] = item;
    }
    _set(state.copyWith(oldNew: list));
  }

  void deleteOldNew(OldNew item) => _set(state.copyWith(oldNew: [for (final o in state.oldNew) if (!identical(o, item)) o]));

  void saveDailyQuiz(DailyQuiz q) => _set(state.copyWith(dailyQuizzes: _upsert(state.dailyQuizzes, q, (e) => e.id)));
  void deleteDailyQuiz(String id) => _set(state.copyWith(dailyQuizzes: [for (final q in state.dailyQuizzes) if (q.id != id) q]));

  void saveJudgment(Judgment j, {bool feature = false}) => _set(state.copyWith(
        judgments: _upsert(state.judgments, j, (e) => e.id),
        featuredJudgmentId: feature ? j.id : null,
      ));

  void setFeaturedJudgment(String id) => _set(state.copyWith(featuredJudgmentId: id));

  void deleteJudgment(String id) => _set(state.copyWith(
        judgments: [for (final j in state.judgments) if (j.id != id) j],
        featuredJudgmentId: state.featuredJudgmentId == id ? '' : null,
      ));

  void saveFeedItem(FeedItem f) => _set(state.copyWith(feed: _upsert(state.feed, f, (e) => e.id)));
  void deleteFeedItem(String id) => _set(state.copyWith(feed: [for (final f in state.feed) if (f.id != id) f]));

  void saveExam(MockExam e) => _set(state.copyWith(exams: _upsert(state.exams, e, (x) => x.id)));
  void deleteExam(String id) => _set(state.copyWith(exams: [for (final e in state.exams) if (e.id != id) e]));

  /// [Opponent] has no id, so it is replaced by identity.
  void saveOpponent(Opponent o, {Opponent? replacing}) {
    final list = [...state.opponents];
    final i = replacing == null ? -1 : list.indexOf(replacing);
    if (i < 0) {
      list.insert(0, o);
    } else {
      list[i] = o;
    }
    _set(state.copyWith(opponents: list));
  }

  void deleteOpponent(Opponent o) => _set(state.copyWith(opponents: [for (final x in state.opponents) if (!identical(x, o)) x]));

  void saveLeagueEntry(LeagueEntry e, {LeagueEntry? replacing}) {
    final list = [...state.league];
    final i = replacing == null ? -1 : list.indexOf(replacing);
    if (i < 0) {
      list.add(e);
    } else {
      list[i] = e;
    }
    list.sort((a, b) => b.xp.compareTo(a.xp));
    _set(state.copyWith(league: list));
  }

  void deleteLeagueEntry(LeagueEntry e) => _set(state.copyWith(league: [for (final x in state.league) if (!identical(x, e)) x]));

  void saveUser(UserProfile u) => _set(state.copyWith(user: u));

  void saveAct(LawAct a) => _set(state.copyWith(acts: _upsert(state.acts, a, (e) => e.id)));
  void deleteAct(String id) => _set(state.copyWith(acts: [for (final a in state.acts) if (a.id != id) a]));

  void saveSection(String actId, LawSection s) {
    final a = state.acts.firstWhere((e) => e.id == actId);
    saveAct(_withSections(a, _upsert(a.sections, s, (e) => e.id)));
  }

  void deleteSection(String actId, String sectionId) {
    final a = state.acts.firstWhere((e) => e.id == actId);
    saveAct(_withSections(a, [for (final s in a.sections) if (s.id != sectionId) s]));
  }

  static LawAct _withSections(LawAct a, List<LawSection> s) =>
      LawAct(id: a.id, code: a.code, title: a.title, subtitle: a.subtitle, year: a.year, replaces: a.replaces, kind: a.kind, sections: s);

  /// Discards every CMS edit and goes back to the app's built-in content.
  void resetToSeed() {
    ref.read(prefsProvider).remove(_prefsKey);
    _set(_seed());
  }

  String exportJson() => const JsonEncoder.withIndent('  ').convert(state.toJson());
}
