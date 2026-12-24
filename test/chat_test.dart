// Ask Senior in the app: answers come from the backend only, the app never invents law, limits and failures are shown as plain notices,
// follow-ups continue the same conversation, and a wrong answer can be reported. A fake backend stands in for the server.
import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:nyaya_kural/data/remote/backend_auth.dart';
import 'package:nyaya_kural/data/remote/chat_api.dart';
import 'package:nyaya_kural/data/remote/token_store.dart';
import 'package:nyaya_kural/data/repositories/content_source.dart';
import 'package:nyaya_kural/state/chat_state.dart';

http.Response ok(Object data, [int status = 200]) => http.Response(jsonEncode({'success': true, 'data': data}), status, headers: {'content-type': 'application/json'});
http.Response err(int status, String code) => http.Response(jsonEncode({'success': false, 'error': {'code': code, 'message': 'server wording that must not be shown'}}), status, headers: {'content-type': 'application/json'});

void main() {
  late List<http.Request> calls;
  late BackendAuth auth;
  late ProviderContainer c;
  http.Response Function(http.Request req, Map body)? chatHandler;
  var remaining = 4;

  Map<String, dynamic> answer({String text = 'Murder is punished by death or imprisonment for life. [src:sec:bns:103]', String status = 'complete', List<Map<String, String>>? sources}) => {
        'conversationId': 'c1',
        'message': {
          'id': 'm1',
          'role': 'assistant',
          'content': text,
          'status': status,
          'sources': sources ?? [{'id': 'sec:bns:103', 'kind': 'section', 'label': 'Sec. 103 BNS · Murder'}, {'id': 'jud:puttaswamy', 'kind': 'judgment', 'label': 'K.S. Puttaswamy v. Union of India'}, {'id': 'sec:coi:21', 'kind': 'section', 'label': 'Art. 21'}],
        },
        'remaining': remaining,
      };

  setUp(() async {
    calls = [];
    remaining = 4;
    chatHandler = null;
    final client = MockClient((req) async {
      calls.add(req);
      final path = req.url.path.replaceFirst('/api/v1', '');
      if (path == '/auth/guest') return ok({'user': {'id': 'u1', 'role': 'learner', 'isAnonymous': false}, 'accessToken': 'a', 'refreshToken': 'r', 'expiresIn': 900}, 201);
      final body = req.body.isEmpty ? <String, dynamic>{} : jsonDecode(req.body) as Map;
      if (chatHandler != null) return chatHandler!(req, body);
      if (path == '/chat/messages') return ok(answer());
      if (path == '/chat/status') return ok({'remaining': 3});
      if (path.endsWith('/report')) return ok({'reported': true}, 201);
      if (path == '/chat/conversations') return ok({'deleted': 2});
      return err(404, 'NOT_FOUND');
    });
    auth = BackendAuth(client: client, store: MemoryTokenStore(), baseUrl: 'http://api.test/api/v1');
    await auth.ensureGuest();
    c = ProviderContainer(overrides: [chatApiProvider.overrideWithValue(ChatApi(auth: auth))]);
  });
  tearDown(() => c.dispose());

  http.Request lastChat() => calls.lastWhere((r) => r.url.path.endsWith('/chat/messages'));

  test('the app has no built-in answers: the greeting is a notice and says it only answers from its library', () {
    final s = c.read(chatProvider);
    expect(s.messages.length, 1);
    expect(s.messages.first.isNotice, isTrue);
    expect(s.messages.first.text, contains('only from the Bare Acts and judgments'));
    expect(calls.where((r) => r.url.path.contains('/chat')), isEmpty, reason: 'nothing is sent until the learner asks');
    expect(const MockContentSource().loadSync(), isNotNull);
  });

  test('a question goes to the backend and the checked answer is shown with its sources as chips the law library can open', () async {
    await c.read(chatProvider.notifier).send('  Explain Section 103 of the BNS ', lang: 'en');
    final s = c.read(chatProvider);
    expect(jsonDecode(lastChat().body), {'question': 'Explain Section 103 of the BNS', 'lang': 'en'});
    expect(s.typing, isFalse);
    expect(s.messages.map((m) => m.fromUser), [false, true, false]);
    final a = s.messages.last;
    expect(a.id, 'm1');
    expect(a.text, 'Murder is punished by death or imprisonment for life.', reason: 'citation tags are hidden; the chips show the sources');
    expect(a.sources, ['BNS Sec. 103', 'K.S. Puttaswamy v. Union of India', 'Constitution Art. 21']);
    expect(a.isNotice, isFalse);
    expect(a.followUps, contains('Quiz me on this'));
    expect(s.conversationId, 'c1');
    expect(s.remaining, 4);
  });

  test('a follow-up continues the same conversation; the language is only sent when it is one the server knows', () async {
    final n = c.read(chatProvider.notifier);
    await n.send('Explain Article 21', lang: 'hi');
    await n.send('Explain simpler', lang: 'ta');
    final b = jsonDecode(lastChat().body) as Map;
    expect(b['conversationId'], 'c1');
    expect(b.containsKey('lang'), isFalse);
    expect(c.read(chatProvider).messages.length, 5);
  });

  test('one question at a time, and blank questions are ignored', () async {
    final n = c.read(chatProvider.notifier);
    final first = n.send('Explain Article 21');
    await n.send('another question while waiting');
    await n.send('   ');
    await first;
    expect(calls.where((r) => r.url.path.endsWith('/chat/messages')).length, 1);
  });

  test('failures are plain notices: the server wording is never shown, nothing is invented, and a retry is offered only when it can help', () async {
    final n = c.read(chatProvider.notifier);
    final cases = {
      'CHAT_LIMIT': (429, 'free questions for today', false),
      'CHAT_DISABLED': (503, 'not available yet', false),
      'CHAT_BUDGET_REACHED': (503, 'resting for today', false),
      'CHAT_REQUIRES_ACCOUNT': (403, 'sign in', false),
      'CHAT_FAILED': (503, 'could not answer', true),
    };
    for (final e in cases.entries) {
      chatHandler = (_, _) => err(e.value.$1, e.key);
      await n.send('Explain Article 21');
      final m = c.read(chatProvider).messages.last;
      expect(m.isNotice, isTrue, reason: e.key);
      expect(m.text, contains(e.value.$2), reason: e.key);
      expect(m.text, isNot(contains('server wording')), reason: e.key);
      expect(m.sources, isEmpty);
      expect(m.followUps.isNotEmpty, e.value.$3, reason: e.key);
      expect(c.read(chatProvider).typing, isFalse);
    }
    expect(ChatApi.messageFor('NETWORK'), contains('Cannot reach the server'));
  });

  test('an unreachable server gives the network notice with a retry that repeats the question', () async {
    final offline = BackendAuth(
      client: MockClient((r) async => r.url.path.endsWith('/auth/guest') ? ok({'user': {'id': 'u1', 'role': 'learner', 'isAnonymous': false}, 'accessToken': 'a', 'refreshToken': 'r', 'expiresIn': 900}, 201) : throw http.ClientException('down')),
      store: MemoryTokenStore(),
      baseUrl: 'http://api.test/api/v1',
    );
    await offline.ensureGuest();
    final c2 = ProviderContainer(overrides: [chatApiProvider.overrideWithValue(ChatApi(auth: offline))]);
    addTearDown(c2.dispose);
    await c2.read(chatProvider.notifier).send('Explain Article 21');
    final m = c2.read(chatProvider).messages.last;
    expect(m.isNotice, isTrue);
    expect(m.followUps, ['Try again: Explain Article 21']);
  });

  test('an answer with no sources, or with parts removed, is labelled as such', () async {
    chatHandler = (_, _) => ok(answer(text: 'I could not find this in my sources.', status: 'not_found', sources: []));
    await c.read(chatProvider.notifier).send('Explain section 999 of the BNS');
    var m = c.read(chatProvider).messages.last;
    expect([m.isNotice, m.sources.isEmpty, m.followUps.isEmpty], [true, true, true]);
    chatHandler = (_, _) => ok(answer(status: 'partial'));
    await c.read(chatProvider.notifier).send('Explain Section 103 of the BNS');
    m = c.read(chatProvider).messages.last;
    expect(m.partial, isTrue);
  });

  test('a quiz question shows the question\'s own explanation first, then follow-ups carry the quiz as context', () async {
    final q = const MockContentSource().loadSync().questions.first;
    final n = c.read(chatProvider.notifier);
    n.explainQuestion(q, null);
    final s = c.read(chatProvider);
    expect(s.messages.length, 2);
    expect(s.messages.last.text, q.explanation);
    expect(s.messages.last.id, isNull, reason: 'a content-library explanation is not an AI answer, so it cannot be reported');
    expect(calls.where((r) => r.url.path.contains('/chat')), isEmpty);
    await n.send('Explain simpler');
    expect((jsonDecode(lastChat().body) as Map)['entry'], {'type': 'quiz', 'id': q.id});
  });

  test('reporting an answer sends the reason; an unknown reason is never sent; the remaining count is refreshed and survives a new chat', () async {
    final n = c.read(chatProvider.notifier);
    await n.send('Explain Article 21');
    expect(await n.report('m1', 'wrong_law'), isTrue);
    final rq = calls.lastWhere((r) => r.url.path.endsWith('/report'));
    expect(rq.url.path, '/api/v1/chat/messages/m1/report');
    expect(jsonDecode(rq.body), {'reason': 'wrong_law'});
    final before = calls.length;
    expect(await n.report('m1', 'bogus'), isFalse);
    expect(calls.length, before);
    await n.refreshRemaining();
    expect(c.read(chatProvider).remaining, 3);
    n.reset();
    expect(c.read(chatProvider).messages.length, 1);
    expect(c.read(chatProvider).remaining, 3);
    expect(c.read(chatProvider).conversationId, isNull);
  });

  test('source chips: sections open as "ACT Sec. n", the Constitution as "Constitution Art. n", others show their label', () {
    String chip(String id, [String label = 'L']) => ChatSource(id, 'x', label).chip;
    expect(chip('sec:bns:103'), 'BNS Sec. 103');
    expect(chip('sec:bns:103(2)'), 'BNS Sec. 103(2)');
    expect(chip('sec:ipc:304a'), 'IPC Sec. 304A');
    expect(chip('sec:coi:21'), 'Constitution Art. 21');
    expect(chip('map:ipc:302:bns:103', 'IPC 302 → BNS 103'), 'IPC 302 → BNS 103');
    expect(chip('web:abc', 'News'), 'News');
  });

  test('citation tags are removed from the text without leaving stray spaces', () {
    expect(ChatApi.cleanText('It replaces IPC 302. [src:sec:bns:103]\nStudy help. [src:jud:x:p45] [src:web:ab12]'), 'It replaces IPC 302.\nStudy help.');
    expect(ChatApi.cleanText('Murder [src:sec:bns:103], then more.'), 'Murder, then more.');
  });

  test('past chats: the list, opening one (messages, chips, no report button on notices), and deleting one', () async {
    final convos = [
      {'id': 'c1', 'title': 'Explain Section 103', 'language': 'en', 'updatedAt': '2026-12-20T10:00:00Z'},
      {'id': 'c2', 'title': '', 'language': 'en', 'updatedAt': 'not a date'},
    ];
    chatHandler = (req, body) {
      final path = req.url.path.replaceFirst('/api/v1', '');
      if (path == '/chat/conversations' && req.method == 'GET') return ok(convos);
      if (path == '/chat/conversations/c1' && req.method == 'GET') {
        return ok({
          'id': 'c1',
          'messages': [
            {'id': 'u1', 'role': 'user', 'content': 'Explain Section 103', 'status': 'complete', 'sources': []},
            {'id': 'a1', 'role': 'assistant', 'content': 'Murder is punished. [src:sec:bns:103]', 'status': 'complete', 'sources': [{'id': 'sec:bns:103', 'kind': 'section', 'label': 'x'}]},
            {'id': 'a2', 'role': 'assistant', 'content': 'I could not find this in my sources.', 'status': 'not_found', 'sources': []},
          ],
        });
      }
      if (path == '/chat/conversations/c1' && req.method == 'DELETE') return ok({'deleted': 1});
      if (path == '/chat/conversations/nope') return err(404, 'NOT_FOUND');
      return err(404, 'NOT_FOUND');
    };
    final api = ChatApi(auth: auth);
    final list = await api.conversations();
    expect(list!.map((x) => x.title), ['Explain Section 103', '']);
    expect(list.first.updatedAt, isNotNull);
    expect(list.last.updatedAt, isNull, reason: 'a bad date must not crash the list');

    final n = c.read(chatProvider.notifier);
    expect(await n.openConversation('nope'), isFalse);
    expect(c.read(chatProvider).messages.length, 1, reason: 'a failed open leaves the chat as it was');
    expect(await n.openConversation('c1'), isTrue);
    final s = c.read(chatProvider);
    expect(s.conversationId, 'c1');
    expect(s.messages.map((m) => m.fromUser), [true, false, false]);
    expect(s.messages[0].id, isNull);
    expect(s.messages[1].text, 'Murder is punished.');
    expect(s.messages[1].sources, ['BNS Sec. 103']);
    expect(s.messages[1].id, 'a1');
    expect(s.messages[2].isNotice, isTrue);

    expect(await n.deleteConversation('nope'), isFalse);
    expect(c.read(chatProvider).messages.length, 3);
    expect(await n.deleteConversation('c1'), isTrue);
    expect(c.read(chatProvider).messages.length, 1, reason: 'deleting the open chat starts a fresh one');
  });

  test('deleting my chats clears the chat on screen only after the server confirmed', () async {
    final n = c.read(chatProvider.notifier);
    await n.send('Explain Article 21');
    chatHandler = (_, _) => err(503, 'DOWN');
    expect(await n.deleteAll(), isFalse);
    expect(c.read(chatProvider).messages.length, 3, reason: 'a failed delete must not look like it worked');
    chatHandler = null;
    expect(await n.deleteAll(), isTrue);
    expect(c.read(chatProvider).messages.length, 1);
    expect(c.read(chatProvider).conversationId, isNull);
  });

  test('deleting my chats calls the server', () async {
    expect(await ChatApi(auth: auth).deleteAll(), isTrue);
    expect(calls.last.method, 'DELETE');
    expect(calls.last.url.path, '/api/v1/chat/conversations');
  });
}
