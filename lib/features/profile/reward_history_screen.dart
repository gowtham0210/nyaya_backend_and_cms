import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../core/theme/app_colors.dart';
import '../../core/theme/app_text.dart';
import '../../core/widgets/buttons.dart';
import '../../core/widgets/scaffolds.dart';
import '../../core/widgets/surfaces.dart';
import '../../state/reward_state.dart';

/// XP and coin history, exactly as the backend's ledger records it (`GET /me/rewards`). Nothing here is computed on
/// this device.
class RewardHistoryScreen extends ConsumerStatefulWidget {
  const RewardHistoryScreen({super.key});

  @override
  ConsumerState<RewardHistoryScreen> createState() => _RewardHistoryState();
}

class _RewardHistoryState extends ConsumerState<RewardHistoryScreen> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(rewardHistoryProvider.notifier).refresh());
  }

  static String _reason(String r) => switch (r) {
        'correct_answers' => 'Correct answers',
        'combo_bonus' => 'Combo bonus',
        'daily_bonus' => 'Daily bonus',
        'exam_completion' => 'Exam completed',
        'exam_score_bonus' => 'Exam score bonus',
        'battle_win' => 'Battle won',
        'battle_draw' => 'Battle drawn',
        'battle_loss' => 'Battle played',
        _ => r.replaceAll('_', ' '),
      };

  static String _when(Object? iso) {
    final d = DateTime.tryParse('$iso')?.toLocal();
    if (d == null) return '';
    const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return '${d.day} ${m[d.month - 1]}, ${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    final h = ref.watch(rewardHistoryProvider);
    return PageScaffold(
      title: 'Reward history',
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (h.items.isEmpty && h.loading) const Center(child: Padding(padding: EdgeInsets.all(24), child: CircularProgressIndicator())),
        if (h.items.isEmpty && !h.loading && h.failed) ...[
          Text('Could not load your rewards. Check your connection and try again.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
          const SizedBox(height: 12),
          AppButton('Retry', kind: BtnKind.outline, onPressed: () => ref.read(rewardHistoryProvider.notifier).refresh()),
        ],
        if (h.items.isEmpty && !h.loading && !h.failed) Text('No rewards yet. XP and coins you earn will be listed here.', style: AppText.small(color: p.muted, w: FontWeight.w400)),
        for (final x in h.items)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: AppCard(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              child: Row(children: [
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(_reason('${x['reason']}'), style: AppText.heading(15, color: p.ink)),
                  Text(_when(x['createdAt']), style: AppText.caption(color: p.muted, w: FontWeight.w500)),
                ])),
                Text('${(x['amount'] as num? ?? 0) > 0 ? '+' : ''}${x['amount']} ${x['kind'] == 'coins' ? 'coins' : 'XP'}', style: AppText.heading(15, color: p.ink)),
              ]),
            ),
          ),
        if (h.hasMore) AppButton(h.loading ? 'Loading…' : 'Load more', kind: BtnKind.outline, onPressed: h.loading ? null : () => ref.read(rewardHistoryProvider.notifier).more()),
      ]),
    );
  }
}
