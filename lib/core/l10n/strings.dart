import 'package:material_ui/material_ui.dart';

/// Light-weight UI translation. English text is the key, so unknown strings
/// simply fall back to English. English and Hindi are translated; the other
/// Indian languages are listed in Language settings as "coming soon", matching
/// the design ("More Indian languages coming soon").
class AppLang extends InheritedWidget {
  const AppLang({super.key, required this.code, required super.child});

  final String code;

  static String of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<AppLang>()?.code ?? 'en';

  @override
  bool updateShouldNotify(AppLang old) => old.code != code;
}

extension TrX on BuildContext {
  /// Translates [text] into the selected app language.
  String t(String text) {
    final lang = AppLang.of(this);
    if (lang == 'en') return text;
    return _hi[text] ?? text;
  }

  bool get isHindi => AppLang.of(this) == 'hi';
}

class AppLanguage {
  const AppLanguage(this.code, this.name, this.native, this.note, this.available);
  final String code;
  final String name;
  final String native;
  final String note;
  final bool available;
}

const List<AppLanguage> appLanguages = [
  AppLanguage('en', 'English', 'English', 'Questions and explanations in English', true),
  AppLanguage('hi', 'Hindi', 'हिंदी', 'Menus and rights packs in Hindi; legal terms in both', true),
  AppLanguage('ta', 'Tamil', 'தமிழ்', 'Coming soon', false),
  AppLanguage('te', 'Telugu', 'తెలుగు', 'Coming soon', false),
  AppLanguage('kn', 'Kannada', 'ಕನ್ನಡ', 'Coming soon', false),
  AppLanguage('ml', 'Malayalam', 'മലയാളം', 'Coming soon', false),
];

const Map<String, String> _hi = {
  // Navigation
  'Home': 'होम',
  'Practice': 'अभ्यास',
  'Arena': 'अखाड़ा',
  'Discover': 'खोजें',
  'Profile': 'प्रोफ़ाइल',
  // Common actions
  'Continue': 'जारी रखें',
  'Back': 'वापस',
  'Skip': 'छोड़ें',
  'Done': 'हो गया',
  'Save': 'सहेजें',
  'Cancel': 'रद्द करें',
  'Get started': 'शुरू करें',
  'I already have an account': 'मेरे पास पहले से खाता है',
  'See all': 'सभी देखें',
  'View all': 'सभी देखें',
  'Full path': 'पूरा रास्ता',
  'View table': 'तालिका देखें',
  'Check answer': 'उत्तर जाँचें',
  'Next question': 'अगला प्रश्न',
  'Start daily quiz': 'दैनिक क्विज़ शुरू करें',
  'Not now': 'अभी नहीं',
  'Maybe later': 'बाद में',
  // Home
  'Good morning': 'सुप्रभात',
  'Good afternoon': 'नमस्ते',
  'Good evening': 'शुभ संध्या',
  'Continue learning': 'सीखना जारी रखें',
  "Today's daily quiz": 'आज की दैनिक क्विज़',
  'Keep the momentum': 'गति बनाए रखें',
  'Daily goal complete': 'दैनिक लक्ष्य पूरा',
  'Judgment of the day': 'आज का निर्णय',
  'Legal tip of the day': 'आज की कानूनी सलाह',
  // Practice
  'Search sections, cases or topics': 'धाराएँ, मामले या विषय खोजें',
  'Study tools': 'अध्ययन के साधन',
  'Subjects': 'विषय',
  'Mistakes notebook': 'गलतियों की नोटबुक',
  'Flashcards': 'फ़्लैशकार्ड',
  'Bookmarks': 'बुकमार्क',
  'Old → New law': 'पुराना → नया कानून',
  'Start mock': 'मॉक शुरू करें',
  'Past papers': 'पिछले प्रश्नपत्र',
  // Arena
  'This week': 'इस सप्ताह',
  'All leagues': 'सभी लीग',
  'Battles': 'मुकाबले',
  'Find opponent': 'प्रतिद्वंद्वी खोजें',
  // Discover
  'This week in law': 'इस सप्ताह कानून में',
  'Case stories': 'मामलों की कहानियाँ',
  'Know your rights': 'अपने अधिकार जानें',
  // Profile & settings
  'Settings': 'सेटिंग्स',
  'Edit profile': 'प्रोफ़ाइल संपादित करें',
  'Add friends': 'मित्र जोड़ें',
  'Learning': 'सीखना',
  'Reminders': 'रिमाइंडर',
  'Appearance and sound': 'दिखावट और ध्वनि',
  'Account': 'खाता',
  'Goal': 'लक्ष्य',
  'Exam date': 'परीक्षा की तारीख',
  'Daily goal': 'दैनिक लक्ष्य',
  'App language': 'ऐप की भाषा',
  'Explanation style': 'व्याख्या शैली',
  'Dark mode': 'डार्क मोड',
  'Sound effects': 'ध्वनि प्रभाव',
  'Haptics': 'हैप्टिक',
  'Language': 'भाषा',
  'Notifications': 'सूचनाएँ',
  'Sign out': 'साइन आउट',
  'Your collection': 'आपका संग्रह',
  'Achievements': 'उपलब्धियाँ',
  // Onboarding
  'Namaste! Which language do you want to learn in?': 'नमस्ते! आप किस भाषा में सीखना चाहते हैं?',
  'What are you preparing for?': 'आप किसकी तैयारी कर रहे हैं?',
  'Learn Indian law 5 minutes a day': 'रोज़ 5 मिनट में भारतीय कानून सीखें',
  // Quiz
  'Correct!': 'सही!',
  'Not quite': 'बिल्कुल नहीं',
  'Lesson complete!': 'पाठ पूरा!',
  'Continue to Home': 'होम पर जाएँ',
  'Share result': 'परिणाम साझा करें',
  // Mock exams
  'Mock exams': 'मॉक परीक्षा',
  'Mock exam history': 'मॉक परीक्षा का इतिहास',
  'Submit test': 'टेस्ट जमा करें',
  'Mark for review': 'समीक्षा के लिए चिह्नित करें',
  'Question palette': 'प्रश्न पैलेट',
  'Saved': 'सहेजा हुआ',
  'Notifications are all caught up': 'सभी सूचनाएँ देख ली गई हैं',
};
