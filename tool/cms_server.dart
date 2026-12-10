// Tiny local content server shared by the CMS (writes) and the mobile app (reads).
//
//   dart run tool/cms_server.dart [port]
//
//   GET /content  -> the JSON the CMS last saved (404 if nothing saved yet)
//   PUT /content  -> replaces it (body = JSON); persisted to tool/cms_content.json
//
//   GET    /users      -> every learner that has opened the app
//   PUT    /users/<id> -> a learner registers / updates their profile (merged)
//   DELETE /users/<id> -> removes a learner (CMS)
//
// Development only: no auth, open CORS. Put a real backend behind the same two
// calls before shipping.
import 'dart:convert';
import 'dart:io';

Future<void> main(List<String> args) async {
  final port = args.isNotEmpty ? int.parse(args.first) : 8787;
  final file = File('tool/cms_content.json');
  final usersFile = File('tool/cms_users.json');
  Map<String, dynamic> users = {};
  if (await usersFile.exists()) {
    try {
      users = jsonDecode(await usersFile.readAsString()) as Map<String, dynamic>;
    } catch (_) {}
  }
  final server = await HttpServer.bind(InternetAddress.anyIPv4, port);
  stdout.writeln('CMS content server on http://localhost:$port/content  (file: ${file.path})');

  await for (final req in server) {
    final res = req.response;
    res.headers
      ..set('Access-Control-Allow-Origin', '*')
      ..set('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS')
      ..set('Access-Control-Allow-Headers', 'Content-Type')
      ..set('Cache-Control', 'no-store');
    try {
      if (req.method == 'OPTIONS') {
        res.statusCode = 204;
      } else if (req.uri.path == '/users' && req.method == 'GET') {
        res.headers.contentType = ContentType.json;
        res.write(jsonEncode(users.values.toList()));
      } else if (req.uri.pathSegments.length == 2 && req.uri.pathSegments.first == 'users') {
        final id = req.uri.pathSegments[1];
        if (req.method == 'PUT') {
          final body = jsonDecode(await utf8.decoder.bind(req).join()) as Map<String, dynamic>;
          final now = DateTime.now().toUtc().toIso8601String();
          final old = users[id] as Map<String, dynamic>?;
          users[id] = {...?old, ...body, 'id': id, 'registeredAt': old?['registeredAt'] ?? now, 'lastSeen': now};
          await usersFile.writeAsString(jsonEncode(users));
          res.statusCode = 204;
        } else if (req.method == 'DELETE') {
          users.remove(id);
          await usersFile.writeAsString(jsonEncode(users));
          res.statusCode = 204;
        } else {
          res.statusCode = 405;
        }
      } else if (req.uri.path != '/content') {
        res.statusCode = 404;
      } else if (req.method == 'GET') {
        if (await file.exists()) {
          res.headers.contentType = ContentType.json;
          res.write(await file.readAsString());
        } else {
          res.statusCode = 404;
        }
      } else if (req.method == 'PUT') {
        final body = await utf8.decoder.bind(req).join();
        jsonDecode(body); // reject anything that is not JSON
        await file.writeAsString(body);
        res.statusCode = 204;
        stdout.writeln('${DateTime.now().toIso8601String()}  saved ${body.length} bytes');
      } else {
        res.statusCode = 405;
      }
    } on FormatException {
      res.statusCode = 400;
    } catch (e) {
      stderr.writeln('error: $e');
      res.statusCode = 500;
    }
    await res.close();
  }
}
