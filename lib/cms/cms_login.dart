import 'package:material_ui/material_ui.dart';

import '../core/constants/assets.dart';
import '../core/theme/app_colors.dart';
import '../core/theme/app_text.dart';
import '../core/widgets/media.dart';
import '../data/remote/cms_remote.dart';
import '../data/remote/supabase_auth.dart';
import 'cms_widgets.dart';

/// Admin sign-in for the CMS (Supabase email + password).
class CmsLogin extends StatefulWidget {
  const CmsLogin({super.key, required this.onSignedIn});
  final VoidCallback onSignedIn;

  @override
  State<CmsLogin> createState() => _CmsLoginState();
}

class _CmsLoginState extends State<CmsLogin> {
  final email = TextEditingController();
  final password = TextEditingController();
  String? error;
  bool busy = false;

  Future<void> _submit() async {
    if (email.text.trim().isEmpty || password.text.isEmpty) {
      setState(() => error = 'Enter your email and password.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    final err = await SbAuth.instance.signIn(email.text, password.text);
    if (err == null && !await const CmsRemote().isAdmin()) {
      await SbAuth.instance.signOut();
      if (mounted) setState(() => error = 'This account is not a CMS admin. Add it to the admins table (see supabase/schema.sql).');
    } else if (err != null) {
      if (mounted) setState(() => error = err);
    } else {
      widget.onSignedIn();
    }
    if (mounted) setState(() => busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.p;
    return Scaffold(
      backgroundColor: p.bg,
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 420),
            child: Container(
              padding: const EdgeInsets.all(28),
              decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(24), border: Border.all(color: p.border), boxShadow: [BoxShadow(color: AppColors.primary.withValues(alpha: 0.12), blurRadius: 40, offset: const Offset(0, 16))]),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Center(child: Pic(Img.owlAvatar, size: 72)),
                  const SizedBox(height: 14),
                  Center(child: Text('Nyaya Kural CMS', style: AppText.heading(24, color: p.ink))),
                  const SizedBox(height: 4),
                  Center(child: Text('Sign in to manage content', style: AppText.small(color: p.muted))),
                  const SizedBox(height: 24),
                  CmsField(label: 'Email', controller: email, keyboard: TextInputType.emailAddress),
                  const SizedBox(height: 14),
                  CmsField(label: 'Password', controller: password, obscure: true, onSubmit: (_) => _submit()),
                  if (error != null) Padding(padding: const EdgeInsets.only(top: 12), child: Text(error!, style: AppText.caption(color: AppColors.wrongText))),
                  const SizedBox(height: 20),
                  CmsButton(busy ? 'Signing in…' : 'Sign in', expand: true, height: 50, icon: 'check', onPressed: busy ? null : _submit),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
