import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../state/app_state.dart';
import 'cms_remote.dart';

/// Registers this install's learner with the content server so the CMS can list
/// every user, and refreshes it (debounced) when the profile or progress changes.
class LearnerSync extends ConsumerStatefulWidget {
  const LearnerSync({super.key, required this.child});
  final Widget child;

  @override
  ConsumerState<LearnerSync> createState() => _LearnerSyncState();
}

class _LearnerSyncState extends ConsumerState<LearnerSync> {
  Timer? _t;

  void _schedule([Duration d = const Duration(seconds: 2)]) {
    _t?.cancel();
    _t = Timer(d, _send);
  }

  void _send() {
    final u = ref.read(userProvider);
    const CmsRemote().registerUser({
      'name': u.name,
      'handle': u.handle,
      'email': u.email,
      'phone': u.phone,
      'city': u.city,
      'college': u.college,
      'bio': u.bio,
      'goalId': u.goalId,
      'isPro': u.isPro,
      'lifetimeXp': u.lifetimeXp,
      'weeklyXp': u.weeklyXp,
      'streak': u.streak,
      'coins': u.coins,
      'accuracy': u.accuracy,
      'questionsAnswered': u.questionsAnswered,
      'battlesWon': u.battlesWon,
      'battlesLost': u.battlesLost,
      'platform': kIsWeb ? 'web' : defaultTargetPlatform.name,
    });
  }

  @override
  void initState() {
    super.initState();
    _schedule(const Duration(seconds: 1));
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(userProvider, (_, _) => _schedule());
    return widget.child;
  }
}
