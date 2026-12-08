export interface InterviewLanguageSpec {
  code: string;
  bcp47: string;
  label: string;
  nativeLabel: string;
  coachNameFemale: string;
  coachNameMale: string;
  greetingTemplate: (ctx: { coachName: string; role: string; company?: string }) => string;
  introPromptTemplate: () => string;
  closingTemplate: (ctx: { role: string }) => string;
  fallbackQuestions: string[];
}

export const INTERVIEW_LANGUAGES: readonly InterviewLanguageSpec[] = [
  {
    code: "en",
    bcp47: "en-US",
    label: "English",
    nativeLabel: "English",
    coachNameFemale: "Maya Sharma",
    coachNameMale: "Alex Mercer",
    greetingTemplate: ({ coachName, role, company }) =>
      `Hello! I am ${coachName}, your AI Interviewer for the ${role}${company ? ` position at ${company}` : ""}. Welcome to your interview. How are you doing today?`,
    introPromptTemplate: () =>
      "Great! Let's begin. Could you briefly introduce yourself and highlight the experience or skills most relevant to this role?",
    closingTemplate: ({ role }) =>
      `Thank you for speaking with me today about the ${role} role. That concludes our interview session. Your detailed performance report is ready for review.`,
    fallbackQuestions: [
      "Walk me through a challenging technical or project problem you solved end-to-end and the tradeoffs you considered.",
      "Tell me about a time you faced tight deadlines or unclear requirements. What actions did you take and what changed as a result?",
      "Which core skill on your resume are you most confident applying in this role, and how have you demonstrated it in practice?",
    ],
  },
  {
    code: "hi",
    bcp47: "hi-IN",
    label: "Hindi",
    nativeLabel: "हिन्दी",
    coachNameFemale: "Kavya Verma",
    coachNameMale: "Aarav Mehta",
    greetingTemplate: ({ coachName, role, company }) =>
      `नमस्ते! मैं ${coachName} हूँ, ${role}${company ? ` (${company})` : ""} पद के लिए आपकी AI इंटरव्यूअर। इंटरव्यू में आपका स्वागत है। आज आप कैसे हैं?`,
    introPromptTemplate: () =>
      "बहुत बढ़िया! चलिए शुरू करते हैं। कृपया अपना संक्षिप्त परिचय दें और बताएं कि आपके कौन से अनुभव या कौशल इस भूमिका के लिए सबसे उपयुक्त हैं?",
    closingTemplate: ({ role }) =>
      `${role} भूमिका के लिए आज समय देने के लिए धन्यवाद। हमारा इंटरव्यू सत्र यहीं समाप्त होता है। आपकी विस्तृत परफॉर्मेंस रिपोर्ट तैयार है।`,
    fallbackQuestions: [
      "अपने किसी ऐसे प्रोजेक्ट या तकनीकी समस्या के बारे में बताएं जिसे आपने शुरू से अंत तक हल किया और उसके मुख्य निर्णय समझाएं।",
      "किसी ऐसे समय का उदाहरण दें जब आपको कम समय में कठिन काम पूरा करना पड़ा। आपने क्या कदम उठाए और उसका परिणाम क्या रहा?",
      "आपके रिज्यूमे का कौन सा प्रमुख कौशल इस भूमिका में सबसे अधिक उपयोगी होगा और आपने इसे कैसे लागू किया है?",
    ],
  },
  {
    code: "mr",
    bcp47: "mr-IN",
    label: "Marathi",
    nativeLabel: "मराठी",
    coachNameFemale: "Aditi Kulkarni",
    coachNameMale: "Rohan Deshmukh",
    greetingTemplate: ({ coachName, role, company }) =>
      `नमस्कार! मी ${coachName}, ${role}${company ? ` (${company})` : ""} पदासाठी तुमची AI इंटरव्ह्यूअर आहे. मुलाखतीत तुमचे स्वागत आहे. आज तुम्ही कसे आहात?`,
    introPromptTemplate: () =>
      "छान! चला सुरुवात करूया. कृपया तुमची थोडक्यात ओळख करून द्या आणि या पदासाठी तुमचा कोणता अनुभव किंवा कौशल्ये सर्वात महत्त्वाची आहेत ते सांगा.",
    closingTemplate: ({ role }) =>
      `${role} पदासाठी आज संवाद साधल्याबद्दल धन्यवाद. आपली मुलाखत येथे पूर्ण झाली आहे. तुमचा सविस्तर कामगिरी अहवाल तयार आहे.`,
    fallbackQuestions: [
      "तुम्ही पूर्ण केलेल्या एखाद्या आव्हानात्मक प्रोजेक्टबद्दल किंवा तांत्रिक समस्येबद्दल सांगा आणि तुम्ही घेतलेले निर्णय स्पष्ट करा.",
      "कमी वेळेत किंवा कठीण परिस्थितीत तुम्ही काम कसे पूर्ण केले याचे एक उदाहरण सांगा — तुम्ही नेमकी कोणती कृती केली आणि त्याचा परिणाम काय झाला?",
      "तुमच्या रेझ्युमेमधील कोणते कौशल्य या नोकरीसाठी सर्वात उपयुक्त आहे असे तुम्हाला वाटते?",
    ],
  },
  {
    code: "es",
    bcp47: "es-ES",
    label: "Spanish",
    nativeLabel: "Español",
    coachNameFemale: "Sofía Navarro",
    coachNameMale: "Mateo Silva",
    greetingTemplate: ({ coachName, role, company }) =>
      `¡Hola! Soy ${coachName}, tu entrevistador de IA para el puesto de ${role}${company ? ` en ${company}` : ""}. Bienvenido a tu entrevista. ¿Cómo estás hoy?`,
    introPromptTemplate: () =>
      "¡Excelente! Empecemos. ¿Podrías presentarte brevemente y destacar tu experiencia más relevante para este puesto?",
    closingTemplate: ({ role }) =>
      `Muchas gracias por tu tiempo hoy para la posición de ${role}. Hemos terminado la entrevista y tu informe detallado está listo.`,
    fallbackQuestions: [
      "Cuéntame sobre un desafío técnico o profesional complejo que hayas resuelto y qué decisiones tomaste.",
      "Describe una situación en la que tuviste que priorizar bajo presión. ¿Qué hiciste y cuál fue el resultado?",
    ],
  },
  {
    code: "fr",
    bcp47: "fr-FR",
    label: "French",
    nativeLabel: "Français",
    coachNameFemale: "Camille Laurent",
    coachNameMale: "Lucas Moreau",
    greetingTemplate: ({ coachName, role, company }) =>
      `Bonjour ! Je suis ${coachName}, votre recruteur IA pour le poste de ${role}${company ? ` chez ${company}` : ""}. Bienvenue. Comment allez-vous aujourd'hui ?`,
    introPromptTemplate: () =>
      "Parfait ! Commençons. Pourriez-vous vous présenter brièvement et mettre en avant vos compétences clés pour ce poste ?",
    closingTemplate: ({ role }) =>
      `Merci pour cet échange concernant le poste de ${role}. Notre entretien est terminé et votre rapport détaillé est disponible.`,
    fallbackQuestions: [
      "Parlez-moi d'un projet complexe que vous avez mené et des choix techniques effectués.",
      "Décrivez une situation où vous avez dû gérer un imprévu sous contrainte de délai.",
    ],
  },
  {
    code: "de",
    bcp47: "de-DE",
    label: "German",
    nativeLabel: "Deutsch",
    coachNameFemale: "Hannah Weber",
    coachNameMale: "Lukas Becker",
    greetingTemplate: ({ coachName, role, company }) =>
      `Hallo! Ich bin ${coachName}, Ihr KI-Interviewer für die Position ${role}${company ? ` bei ${company}` : ""}. Willkommen! Wie geht es Ihnen heute?`,
    introPromptTemplate: () =>
      "Wunderbar! Fangen wir an. Könnten Sie sich kurz vorstellen und Ihre relevantesten Erfahrungen für diese Rolle beschreiben?",
    closingTemplate: ({ role }) =>
      `Vielen Dank für das Gespräch zur Position ${role}. Das Interview ist nun abgeschlossen und Ihr Bericht steht bereit.`,
    fallbackQuestions: [
      "Beschreiben Sie ein anspruchsvolles Projekt aus Ihrem Lebenslauf und welche technischen Entscheidungen Sie getroffen haben.",
      "Wie gehen Sie vor, wenn Anforderungen unklar sind oder enge Fristen bestehen?",
    ],
  },
  {
    code: "pt",
    bcp47: "pt-BR",
    label: "Portuguese",
    nativeLabel: "Português",
    coachNameFemale: "Beatriz Almeida",
    coachNameMale: "Rafael Costa",
    greetingTemplate: ({ coachName, role, company }) =>
      `Olá! Eu sou ${coachName}, seu entrevistador de IA para a vaga de ${role}${company ? ` na ${company}` : ""}. Como você está hoje?`,
    introPromptTemplate: () =>
      "Ótimo! Vamos começar. Você poderia se apresentar brevemente e contar sobre sua experiência mais relevante para esta vaga?",
    closingTemplate: ({ role }) =>
      `Muito obrigado pela conversa hoje sobre a vaga de ${role}. Concluímos a entrevista e seu relatório está pronto.`,
    fallbackQuestions: [
      "Conte sobre um problema complexo que você resolveu e quais decisões foram mais importantes.",
      "Descreva uma situação em que precisou colaborar sob pressão de prazo.",
    ],
  },
  {
    code: "ar",
    bcp47: "ar-SA",
    label: "Arabic",
    nativeLabel: "العربية",
    coachNameFemale: "Nadia Al-Mansoor",
    coachNameMale: "Tariq Hassan",
    greetingTemplate: ({ coachName, role, company }) =>
      `مرحباً! أنا ${coachName}، المحاور الذكي لوظيفة ${role}${company ? ` في ${company}` : ""}. أهلاً بك في المقابلة. كيف حالك اليوم؟`,
    introPromptTemplate: () =>
      "رائع! لنبدأ. هل يمكنك تقديم نفسك بإيجاز وذكر أبرز خبراتك ومهاراتك المرتبطة بهذه الوظيفة؟",
    closingTemplate: ({ role }) =>
      `شكراً لك على وقتك اليوم لمناقشة وظيفة ${role}. انتهت المقابلة الآن وتقرير الأداء التفصيلي جاهز.`,
    fallbackQuestions: [
      "حدثني عن مشروع أو مشكلة تقنية معقدة قمت بحلها والخطوات التي اتبعتها.",
      "اذكر موقفاً واجهت فيه ضغط عمل أو أولويات متعارضة وكيف تصرفت.",
    ],
  },
  {
    code: "ja",
    bcp47: "ja-JP",
    label: "Japanese",
    nativeLabel: "日本語",
    coachNameFemale: "Yuki Takahashi",
    coachNameMale: "Kenji Sato",
    greetingTemplate: ({ coachName, role, company }) =>
      `こんにちは。${role}${company ? `（${company}）` : ""}のAI面接官を担当する${coachName}です。本日はお越しいただきありがとうございます。ご体調はいかがですか？`,
    introPromptTemplate: () =>
      "ありがとうございます。では始めましょう。簡単に自己紹介と、このポジションに関連するご経験をお話しいただけますか？",
    closingTemplate: ({ role }) =>
      `本日は${role}の面接にお時間いただきありがとうございました。面接は以上です。詳細なフィードバックレポートをご確認ください。`,
    fallbackQuestions: [
      "これまでに取り組んだ技術的または業務上の課題と、どのように解決したか教えてください。",
      "厳しいスケジュールの中で優先順位をどのように判断したか、具体例を教えてください。",
    ],
  },
  {
    code: "zh",
    bcp47: "zh-CN",
    label: "Chinese",
    nativeLabel: "中文",
    coachNameFemale: "Lin Chen",
    coachNameMale: "Wei Zhang",
    greetingTemplate: ({ coachName, role, company }) =>
      `你好！我是${coachName}，本次担任${company ? `${company}` : ""}${role}职位的AI面试官。欢迎参加面试，你今天状态怎么样？`,
    introPromptTemplate: () =>
      "很好，我们开始吧。请简单做个自我介绍，并谈谈你与这个岗位最相关的经验或技能。",
    closingTemplate: ({ role }) =>
      `感谢你今天参与${role}岗位的面试。我们的面试到此结束，你的详细评估报告已经生成。`,
    fallbackQuestions: [
      "请介绍一个你解决过的有挑战性的项目或技术问题，以及你的关键决策。",
      "请分享一次你在时间紧张或需求不明确时是如何推进工作的。",
    ],
  },
  {
    code: "bn",
    bcp47: "bn-IN",
    label: "Bengali",
    nativeLabel: "বাংলা",
    coachNameFemale: "Ananya Sen",
    coachNameMale: "Arjun Bose",
    greetingTemplate: ({ coachName, role, company }) =>
      `নমস্কার! আমি ${coachName}, ${role}${company ? ` (${company})` : ""} পদের জন্য আপনার AI ইন্টারভিউয়ার। ইন্টারভিউতে স্বাগতম। আজ আপনি কেমন আছেন?`,
    introPromptTemplate: () =>
      "খুব ভালো! চলুন শুরু করি। অনুগ্রহ করে আপনার সংক্ষিপ্ত পরিচয় দিন এবং এই পদের জন্য আপনার প্রাসঙ্গিক অভিজ্ঞতা সম্পর্কে বলুন।",
    closingTemplate: ({ role }) =>
      `${role} পদের জন্য আজ কথা বলার জন্য ধন্যবাদ। আমাদের ইন্টারভিউ শেষ হয়েছে এবং আপনার বিস্তারিত রিপোর্ট তৈরি হয়ে গেছে।`,
    fallbackQuestions: [
      "আপনার করা একটি চ্যালেঞ্জিং প্রজেক্ট বা সমস্যার সমাধান সম্পর্কে বিস্তারিত বলুন।",
      "সময়ের চাপ বা কঠিন পরিস্থিতিতে আপনি কীভাবে সিদ্ধান্ত নিয়েছেন তার একটি উদাহরণ দিন।",
    ],
  },
  {
    code: "ta",
    bcp47: "ta-IN",
    label: "Tamil",
    nativeLabel: "தமிழ்",
    coachNameFemale: "Divya Subramanian",
    coachNameMale: "Karthik Nair",
    greetingTemplate: ({ coachName, role, company }) =>
      `வணக்கம்! நான் ${coachName}, ${role}${company ? ` (${company})` : ""} பதவிக்கான உங்கள் AI நேர்காணலர். நேர்காணலுக்கு வரவேற்கிறேன். இன்று எப்படி இருக்கிறீர்கள்?`,
    introPromptTemplate: () =>
      "மிக நன்று! தொடங்கலாம். உங்களைப் பற்றி சுருக்கமாக அறிமுகப்படுத்தி, இந்தப் பதவிக்குப் பொருத்தமான உங்கள் அனுபவத்தைக் கூறவும்.",
    closingTemplate: ({ role }) =>
      `${role} பதவிக்கான இன்றைய நேர்காணலில் பங்கேற்றதற்கு நன்றி. உங்கள் விரிவான மதிப்பீட்டு அறிக்கை தயாராக உள்ளது.`,
    fallbackQuestions: [
      "நீங்கள் தீர்த்த ஒரு சவாலான தொழில்நுட்ப அல்லது திட்டப் பிரச்சனையைப் பற்றி விளக்குங்கள்.",
      "கால அழுத்தம் இருந்த சூழ்நிலையில் நீங்கள் எவ்வாறு முன்னுரிமை அளித்து செயல்பட்டீர்கள் என்பதைப் பகிரவும்.",
    ],
  },
  {
    code: "te",
    bcp47: "te-IN",
    label: "Telugu",
    nativeLabel: "తెలుగు",
    coachNameFemale: "Meghana Rao",
    coachNameMale: "Vikram Reddy",
    greetingTemplate: ({ coachName, role, company }) =>
      `నమస్కారం! నేను ${coachName}, ${role}${company ? ` (${company})` : ""} ఉద్యోగానికి మీ AI ఇంటర్వ్యూయర్‌ని. ఇంటర్వ్యూకి స్వాగతం. ఈరోజు మీరు ఎలా ఉన్నారు?`,
    introPromptTemplate: () =>
      "చాలా బాగుంది! ప్రారంభిద్దాం. దయచేసి మీ గురించి క్లుప్తంగా పరిచయం చేసి, ఈ పాత్రకు సంబంధించిన మీ అనుభవాన్ని చెప్పండి.",
    closingTemplate: ({ role }) =>
      `${role} పాత్ర గురించి ఈరోజు మాట్లాడినందుకు ధన్యవాదాలు. మన ఇంటర్వ్యూ పూర్తయింది, మీ వివరణాత్మక నివేదిక సిద్ధంగా ఉంది.`,
    fallbackQuestions: [
      "మీరు పరిష్కరించిన ఒక క్లిష్టమైన ప్రాజెక్ట్ లేదా సాంకేతిక సమస్య గురించి మరియు తీసుకున్న నిర్ణయాలను వివరించండి.",
      "సమయ పరిమితులు ఉన్నప్పుడు మీరు పనిని ఎలా ప్లాన్ చేసి పూర్తి చేశారో ఒక ఉదాహరణ చెప్పండి.",
    ],
  },
] as const;

export function getLanguageSpec(codeOrBcp47?: string | null): InterviewLanguageSpec {
  const clean = (codeOrBcp47 || "en").trim().toLowerCase();
  const base = clean.split(/[-_]/)[0];
  return (
    INTERVIEW_LANGUAGES.find(
      (l) => l.code === clean || l.bcp47.toLowerCase() === clean || l.code === base
    ) || {
      code: clean || "en",
      bcp47: codeOrBcp47 && codeOrBcp47.includes("-") ? codeOrBcp47 : `${base || "en"}-US`,
      label: codeOrBcp47 || "Custom Language",
      nativeLabel: codeOrBcp47 || "Custom",
      coachNameFemale: "Maya Sharma",
      coachNameMale: "Alex Mercer",
      greetingTemplate: INTERVIEW_LANGUAGES[0].greetingTemplate,
      introPromptTemplate: INTERVIEW_LANGUAGES[0].introPromptTemplate,
      closingTemplate: INTERVIEW_LANGUAGES[0].closingTemplate,
      fallbackQuestions: INTERVIEW_LANGUAGES[0].fallbackQuestions,
    }
  );
}

const FEMALE_VOICE_HINTS = [
  "female",
  "woman",
  "maya",
  "aria",
  "jenny",
  "zira",
  "samantha",
  "victoria",
  "karen",
  "moira",
  "veena",
  "lekha",
  "swara",
  "heera",
  "kalpana",
  "neerja",
  "kavya",
  "monica",
  "paulina",
  "amelie",
  "hortense",
  "katja",
  "hedda",
  "luciana",
  "kyoko",
  "ting-ting",
  "xiaoxiao",
  "yaoyao",
  "salma",
  "pallavi",
  "shruti",
  "tanishaa",
];

const MALE_VOICE_HINTS = [
  "male",
  "man",
  "guy",
  "david",
  "mark",
  "alex",
  "daniel",
  "aaron",
  "rishi",
  "prabhat",
  "madhur",
  "hemant",
  "ravi",
  "jorge",
  "pablo",
  "thomas",
  "henri",
  "stefan",
  "conrad",
  "daniel",
  "ichiro",
  "keita",
  "kangkang",
  "yunxi",
  "hamed",
  "valluvar",
  "mohan",
  "bashkar",
];

export interface MinimalSpeechVoice {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/**
 * Selects the best matching Web Speech API voice for the target language and coach gender.
 * Falls back gracefully to gender pitch shift if OS only provides one voice for a language.
 */
export function pickBestSpeechVoice<T extends MinimalSpeechVoice>(
  voices: T[],
  languageCodeOrBcp47: string,
  coachGender: "female" | "male"
): {
  voice: T | null;
  matchedLanguage: boolean;
  matchedGender: boolean;
  recommendedPitch: number;
} {
  if (!voices || voices.length === 0) {
    return {
      voice: null,
      matchedLanguage: false,
      matchedGender: false,
      recommendedPitch: coachGender === "female" ? 1.08 : 0.92,
    };
  }

  const spec = getLanguageSpec(languageCodeOrBcp47);
  const targetBcp = spec.bcp47.toLowerCase();
  const targetLangPrefix = spec.code.toLowerCase();

  const exactLang = voices.filter((v) => v.lang.toLowerCase() === targetBcp);
  const prefixLang = voices.filter((v) => v.lang.toLowerCase().startsWith(targetLangPrefix));
  const pool = exactLang.length > 0 ? exactLang : prefixLang.length > 0 ? prefixLang : voices;
  const matchedLanguage = exactLang.length > 0 || prefixLang.length > 0;

  const targetHints = coachGender === "female" ? FEMALE_VOICE_HINTS : MALE_VOICE_HINTS;
  const oppositeHints = coachGender === "female" ? MALE_VOICE_HINTS : FEMALE_VOICE_HINTS;

  let bestVoice: T | null = null;
  let bestScore = -999;
  let matchedGender = false;

  for (const v of pool) {
    const lowerName = v.name.toLowerCase();
    let score = 0;
    if (v.lang.toLowerCase() === targetBcp) score += 20;
    else if (v.lang.toLowerCase().startsWith(targetLangPrefix)) score += 12;

    if (lowerName.includes("natural") || lowerName.includes("neural") || lowerName.includes("google")) {
      score += 6;
    }

    const hitsTarget = targetHints.some((h) => lowerName.includes(h));
    const hitsOpposite = oppositeHints.some((h) => lowerName.includes(h));
    if (hitsTarget) {
      score += 30;
    } else if (hitsOpposite) {
      score -= 25;
    }

    if (score > bestScore) {
      bestScore = score;
      bestVoice = v;
      matchedGender = hitsTarget;
    }
  }

  return {
    voice: bestVoice,
    matchedLanguage,
    matchedGender,
    recommendedPitch: matchedGender ? 1.0 : coachGender === "female" ? 1.09 : 0.9,
  };
}
