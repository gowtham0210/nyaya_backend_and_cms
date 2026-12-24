/// Route paths. Keep every path here so screens never hard-code strings.
abstract final class R {
  static const splash = '/splash';

  // Onboarding
  static const welcome = '/onboarding/welcome';
  static const language = '/onboarding/language';
  static const goal = '/onboarding/goal';
  static const plan = '/onboarding/plan';
  static const firstWin = '/onboarding/first-win';
  static const reminders = '/onboarding/reminders';

  // Auth
  static const signIn = '/sign-in';
  static const signUp = '/sign-up';
  static const otp = '/otp';
  static const forgot = '/forgot-password';
  static const resetDone = '/reset-password';

  // Tabs
  static const home = '/home';
  static const practice = '/practice';
  static const arena = '/arena';
  static const discover = '/discover';
  static const profile = '/profile';

  // Quiz
  static const quiz = '/quiz';
  static const quizResult = '/quiz/result';
  static const ask = '/ask';
  static const askHistory = '/ask/history';
  static const review = '/review';
  static const reviewSession = '/review/session';
  static const reviewSummary = '/review/summary';

  // Learning
  static const learn = '/learn';
  static String chapter(String id) => '/learn/$id';

  // Practice
  static String subject(String id) => '/practice/subject/$id';
  static const mistakes = '/practice/mistakes';
  static const flashcards = '/practice/flashcards';
  static const oldNew = '/practice/old-new';
  static const clatHub = '/practice/clat';
  static const aibeHub = '/practice/aibe';
  static const search = '/search';

  // Laws
  static const laws = '/laws';
  static String act(String id) => '/laws/$id';
  static String section(String act, String id) => '/laws/$act/$id';

  // Discover
  static String judgment(String id) => '/discover/judgment/$id';
  static String rights(String id) => '/discover/rights/$id';
  static String article(String id) => '/discover/article/$id';
  static const highCourt = '/discover/high-court';
  static const news = '/discover/news';
  static const tips = '/discover/tips';
  static String tip(String id) => '/tip/$id';
  static const saved = '/saved';

  // Arena
  static const promotion = '/arena/promotion';
  static const battle = '/battle';
  static const battleMatch = '/battle/match';
  static const battleLive = '/battle/live';
  static const battleVerdict = '/battle/verdict';

  // Mock exams
  static const mock = '/mock';
  static String mockExam(String id) => '/mock/exam/$id';
  static String mockAttempt(String id) => '/mock/attempt/$id';
  static String mockResult(String id) => '/mock/result/$id';
  static String mockReview(String id) => '/mock/review/$id';
  static const mockHistory = '/mock/history';

  // Profile
  static const collection = '/profile/collection';
  static const rewardHistory = '/profile/rewards';
  static const editProfile = '/profile/edit';
  static const settings = '/settings';
  static const settingsLanguage = '/settings/language';
  static const settingsNotifications = '/settings/notifications';
  static const settingsGoal = '/settings/goal';
  static const notifications = '/notifications';
  static String legal(String doc) => '/legal/$doc';

  // Pro
  static const pro = '/pro';
  static const proWelcome = '/pro/welcome';
}
