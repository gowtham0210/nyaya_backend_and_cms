import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

extension BackNavigation on BuildContext {
  /// Go back one page. If there is nothing to go back to (the screen was
  /// opened directly), fall back to [fallback] instead of doing nothing.
  void popOrGo(String fallback) => canPop() ? pop() : go(fallback);
}
