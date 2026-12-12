/**
 * The customer's page in English, Hindi or Marathi.
 *
 * What is translated is the page's own fixed wording: the booking screen, the
 * open or closed line, the week table, and the names a button or section has
 * until the owner renames it. What the owner wrote (their services, answers,
 * a button they renamed) is shown as they wrote it.
 *
 * The language is the customer's choice, made at the foot of the page and
 * remembered on their device. Until they choose, it follows the device when
 * the device is set to Hindi or Marathi, and is English otherwise.
 *
 * Dates and times come from the device's own calendar (Intl), with the digits
 * people type and read on a phone (1, 2, 3), in every language.
 */
import { useSyncExternalStore } from "react";

export type Lang = "en" | "hi" | "mr";

/** Each language, named in itself. */
export const LANGS: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "hi", name: "हिंदी" },
  { id: "mr", name: "मराठी" },
];

const LOCALE: Record<Lang, string> = { en: "en-IN", hi: "hi-IN-u-nu-latn", mr: "mr-IN-u-nu-latn" };

/** Every sentence of the page's own, in each language. */
export const WORDS = {
  // ── the top of the page ──
  verified: { en: "Verified owner", hi: "सत्यापित मालिक", mr: "पडताळलेला मालक" },
  notJoined: { en: "Not on plnt yet.", hi: "अभी plnt पर नहीं है।", mr: "अजून plnt वर नाही." },
  claimPage: {
    en: "Is this your business? Claim this page",
    hi: "क्या यह आपका व्यवसाय है? यह पेज अपना बनाएँ",
    mr: "हा तुमचा व्यवसाय आहे का? हे पान तुमचे करा",
  },
  onGoogle: { en: "({n} on Google)", hi: "(Google पर {n})", mr: "(Google वर {n})" },
  openNow: { en: "Open now, closes {time}", hi: "अभी खुला है, {time} तक", mr: "आता उघडे आहे, {time} पर्यंत" },
  closedNow: { en: "Closed now, opens {when}", hi: "अभी बंद है, {when} को खुलेगा", mr: "आता बंद आहे, {when} ला उघडेल" },
  open24: { en: "Open 24 hours", hi: "24 घंटे खुला", mr: "24 तास उघडे" },
  // ── hours and location ──
  everyDay: { en: "Every day", hi: "हर दिन", mr: "दररोज" },
  closed: { en: "Closed", hi: "बंद", mr: "बंद" },
  range: { en: "{a} to {b}", hi: "{a} से {b}", mr: "{a} ते {b}" },
  getDirections: { en: "Get directions", hi: "रास्ता देखें", mr: "रस्ता पहा" },
  photosBy: { en: "Photos: {names}", hi: "तस्वीरें: {names}", mr: "फोटो: {names}" },
  tellMeAbout: { en: "Tell me about {name}", hi: "{name} के बारे में बताइए", mr: "{name} बद्दल सांगा" },
  // ── picking a day and a time ──
  day: { en: "Day", hi: "दिन", mr: "दिवस" },
  today: { en: "Today", hi: "आज", mr: "आज" },
  later: { en: "Later", hi: "बाद में", mr: "नंतर" },
  pickLater: { en: "Pick a later day", hi: "बाद का कोई दिन चुनें", mr: "नंतरचा दिवस निवडा" },
  pickAnother: { en: "{day}, pick another day", hi: "{day}, दूसरा दिन चुनें", mr: "{day}, दुसरा दिवस निवडा" },
  timeOn: { en: "Time on {day}", hi: "{day} का समय", mr: "{day} ची वेळ" },
  timesFailed: { en: "The times did not load.", hi: "समय नहीं दिख पाए।", mr: "वेळा दिसल्या नाहीत." },
  tryAgain: { en: "Try again", hi: "फिर कोशिश करें", mr: "पुन्हा प्रयत्न करा" },
  noTimesToday: {
    en: "No times left today. Pick another day.",
    hi: "आज कोई समय नहीं बचा। दूसरा दिन चुनें।",
    mr: "आज कोणतीही वेळ शिल्लक नाही. दुसरा दिवस निवडा.",
  },
  noTimesDay: {
    en: "No times on this day. Pick another day.",
    hi: "इस दिन कोई समय नहीं है। दूसरा दिन चुनें।",
    mr: "या दिवशी कोणतीही वेळ नाही. दुसरा दिवस निवडा.",
  },
  alreadyBooked: { en: "{time}, already booked", hi: "{time}, पहले से बुक है", mr: "{time}, आधीच बुक झाली आहे" },
  // ── the booking screen ──
  backTo: { en: "Back to {name}", hi: "{name} पर वापस", mr: "{name} कडे परत" },
  forWhat: { en: "For", hi: "किस लिए", mr: "कशासाठी" },
  nothingPicked: { en: "Nothing picked", hi: "कुछ नहीं चुना", mr: "काही निवडले नाही" },
  change: { en: "Change", hi: "बदलें", mr: "बदला" },
  choose: { en: "Choose", hi: "चुनें", mr: "निवडा" },
  asks: { en: "{name} asks", hi: "{name} को यह जानना है", mr: "{name} ला हे जाणून घ्यायचे आहे" },
  answersGo: {
    en: "Your answers go to the business with your booking.",
    hi: "आपके जवाब बुकिंग के साथ व्यवसाय को भेजे जाते हैं।",
    mr: "तुमची उत्तरे बुकिंगसोबत व्यवसायाला पाठवली जातात.",
  },
  yourName: { en: "Your name", hi: "आपका नाम", mr: "तुमचे नाव" },
  phone: { en: "Phone number", hi: "फ़ोन नंबर", mr: "फोन नंबर" },
  phoneWhy: {
    en: "So {name} can reach you about this booking.",
    hi: "ताकि {name} इस बुकिंग के बारे में आपसे संपर्क कर सके।",
    mr: "म्हणजे {name} या बुकिंगबद्दल तुमच्याशी संपर्क साधू शकेल.",
  },
  optional: { en: "(optional)", hi: "(वैकल्पिक)", mr: "(ऐच्छिक)" },
  booking: { en: "Booking", hi: "बुकिंग हो रही है", mr: "बुकिंग होत आहे" },
  bookAt: { en: "Book {day}, {time}", hi: "{day}, {time} बुक करें", mr: "{day}, {time} बुक करा" },
  pickTime: { en: "Pick a time", hi: "समय चुनें", mr: "वेळ निवडा" },
  connecting: { en: "Connecting to the business.", hi: "व्यवसाय से जुड़ रहे हैं।", mr: "व्यवसायाशी जोडत आहे." },
  addName: { en: "Add your name to book.", hi: "बुक करने के लिए अपना नाम लिखें।", mr: "बुक करण्यासाठी तुमचे नाव लिहा." },
  addPhone: {
    en: "Add your phone number to book.",
    hi: "बुक करने के लिए अपना फ़ोन नंबर लिखें।",
    mr: "बुक करण्यासाठी तुमचा फोन नंबर लिहा.",
  },
  answerTo: { en: 'Answer "{q}" to book.', hi: 'बुक करने के लिए "{q}" का जवाब दें।', mr: 'बुक करण्यासाठी "{q}" चे उत्तर द्या.' },
  depositNote: {
    en: "A {amount} deposit holds your time. It comes back if you cancel.",
    hi: "{amount} की जमा राशि से आपका समय पक्का रहता है। रद्द करने पर यह वापस मिल जाती है।",
    mr: "{amount} अनामत रकमेने तुमची वेळ राखून ठेवली जाते. रद्द केल्यास ती परत मिळते.",
  },
  noPayment: {
    en: "No payment now. Cancel any time from Your bookings.",
    hi: "अभी कोई भुगतान नहीं। Your bookings से कभी भी रद्द करें।",
    mr: "आत्ता पैसे भरायचे नाहीत. Your bookings मधून कधीही रद्द करा.",
  },
  failed: { en: "That did not go through: {reason}.", hi: "यह नहीं हो पाया: {reason}.", mr: "हे झाले नाही: {reason}." },
  notConnected: {
    en: "not connected right now, try again in a moment",
    hi: "अभी संपर्क नहीं है, थोड़ी देर में फिर कोशिश करें",
    mr: "आत्ता संपर्क नाही, थोड्या वेळाने पुन्हा प्रयत्न करा",
  },
  // ── booked ──
  bookedFor: { en: "Booked for {day}, {time}", hi: "{day}, {time} के लिए बुकिंग हो गई", mr: "{day}, {time} साठी बुकिंग झाली" },
  bookingNumber: {
    en: "Your booking number is {id}.",
    hi: "आपका बुकिंग नंबर {id} है।",
    mr: "तुमचा बुकिंग क्रमांक {id} आहे.",
  },
  changeOrCancel: {
    en: "Change or cancel it from Your bookings.",
    hi: "इसे Your bookings से बदलें या रद्द करें।",
    mr: "Your bookings मधून ती बदला किंवा रद्द करा.",
  },
  addToCalendar: { en: "Add to calendar", hi: "कैलेंडर में जोड़ें", mr: "कॅलेंडरमध्ये जोडा" },
  directions: { en: "Directions", hi: "रास्ता", mr: "रस्ता" },
  depositIntro: {
    en: "{name} holds a time with a deposit. Pay it here to confirm; it comes back to you if you cancel.",
    hi: "{name} समय पक्का करने के लिए जमा राशि लेता है। पुष्टि के लिए यहाँ भुगतान करें; रद्द करने पर यह वापस मिल जाती है।",
    mr: "{name} वेळ राखून ठेवण्यासाठी अनामत रक्कम घेते. नक्की करण्यासाठी इथे भरा; रद्द केल्यास ती परत मिळते.",
  },
  // ── the email step ──
  whereToSend: {
    en: "Where should we send your confirmation?",
    hi: "आपकी बुकिंग की पुष्टि कहाँ भेजें?",
    mr: "तुमच्या बुकिंगची खात्री कुठे पाठवायची?",
  },
  weEmail: {
    en: "We email your booking and a reminder before your time.",
    hi: "हम आपकी बुकिंग और समय से पहले एक रिमाइंडर ईमेल करते हैं।",
    mr: "आम्ही तुमची बुकिंग आणि वेळेआधी एक आठवण ईमेलने पाठवतो.",
  },
  withGoogle: { en: "Continue with Google", hi: "Google से आगे बढ़ें", mr: "Google ने पुढे जा" },
  asGuest: { en: "or continue as guest with email", hi: "या सिर्फ़ ईमेल देकर आगे बढ़ें", mr: "किंवा फक्त ईमेल देऊन पुढे जा" },
  confirmBooking: { en: "Confirm booking", hi: "बुकिंग पक्की करें", mr: "बुकिंग नक्की करा" },
  cancel: { en: "Cancel", hi: "रद्द करें", mr: "रद्द करा" },
  language: { en: "Language", hi: "भाषा", mr: "भाषा" },
  // ── where the customer's details go ──
  detailsGo: {
    en: "Your details go to {name} to manage this booking.",
    hi: "आपकी जानकारी इस बुकिंग के लिए {name} को दी जाती है।",
    mr: "तुमची माहिती या बुकिंगसाठी {name} ला दिली जाते.",
  },
  howUsed: { en: "How your details are used", hi: "आपकी जानकारी का उपयोग कैसे होता है", mr: "तुमची माहिती कशी वापरली जाते" },
} satisfies Record<string, Record<Lang, string>>;

export type Word = keyof typeof WORDS;

/** One of the page's own sentences in `lang`, with its {blanks} filled in. */
export function say(lang: Lang, key: Word, fill: Record<string, string | number> = {}): string {
  return WORDS[key][lang].replace(/\{(\w+)\}/g, (_all, name: string) => String(fill[name] ?? ""));
}

/** The names a button or a section has until the owner gives it one of their
 *  own. A name the owner chose is not in here and is shown as they wrote it. */
const GIVEN: Record<string, Record<"hi" | "mr", string>> = {
  "Book an appointment": { hi: "अपॉइंटमेंट बुक करें", mr: "अपॉइंटमेंट बुक करा" },
  "Reserve a table": { hi: "टेबल बुक करें", mr: "टेबल बुक करा" },
  "Book a session": { hi: "सेशन बुक करें", mr: "सेशन बुक करा" },
  Book: { hi: "बुक करें", mr: "बुक करा" },
  Ask: { hi: "पूछें", mr: "विचारा" },
  Call: { hi: "कॉल करें", mr: "कॉल करा" },
  Directions: { hi: "रास्ता", mr: "रस्ता" },
  Services: { hi: "सेवाएँ", mr: "सेवा" },
  Treatments: { hi: "उपचार", mr: "उपचार" },
  Photos: { hi: "तस्वीरें", mr: "फोटो" },
  "Common questions": { hi: "आम सवाल", mr: "नेहमीचे प्रश्न" },
  "Hours and location": { hi: "समय और पता", mr: "वेळ आणि पत्ता" },
  Links: { hi: "लिंक", mr: "लिंक" },
  About: { hi: "हमारे बारे में", mr: "आमच्याबद्दल" },
};

export function given(lang: Lang, name: string): string {
  return lang === "en" ? name : GIVEN[name]?.[lang] ?? name;
}

/** What the server says when it refuses a booking, in `lang`. A sentence it
 *  adds later, or one of the owner's own questions, is shown as it came. */
const REFUSALS: Record<string, Record<"hi" | "mr", string>> = {
  "that time has just been taken, please pick another": {
    hi: "वह समय अभी किसी और ने ले लिया है, कृपया दूसरा चुनें",
    mr: "ती वेळ नुकतीच दुसऱ्याने घेतली आहे, कृपया दुसरी निवडा",
  },
  "Please give a phone number the business can reach you on": {
    hi: "कृपया ऐसा फ़ोन नंबर दें जिस पर आपसे संपर्क हो सके",
    mr: "कृपया तुमच्याशी संपर्क साधता येईल असा फोन नंबर द्या",
  },
  "slow down, too many requests": {
    hi: "थोड़ा रुकें, बहुत सारे अनुरोध आ गए हैं",
    mr: "थोडे थांबा, खूप विनंत्या आल्या आहेत",
  },
  "this business does not take bookings here yet": {
    hi: "यह व्यवसाय अभी यहाँ बुकिंग नहीं लेता",
    mr: "हा व्यवसाय सध्या इथे बुकिंग घेत नाही",
  },
  "pick a time first": { hi: "पहले समय चुनें", mr: "आधी वेळ निवडा" },
};

export function refusal(lang: Lang, reason: string): string {
  return lang === "en" ? reason : REFUSALS[reason]?.[lang] ?? reason;
}

/* ───────────────────────────── dates and times ────────────────────── */

const fmt = (lang: Lang, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE[lang], options);

/** "Friday 12 December" */
export function dayLong(lang: Lang, d: Date): string {
  const parts = fmt(lang, { weekday: "long", day: "numeric", month: "long" }).formatToParts(d);
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${of("weekday")} ${of("day")} ${of("month")}`;
}

/** "Friday" */
export const weekday = (lang: Lang, d: Date) => fmt(lang, { weekday: "long" }).format(d);

/** "Fri" */
export const weekdayShort = (lang: Lang, d: Date) => fmt(lang, { weekday: "short" }).format(d);

/** "12 Dec" */
export function dayMonth(lang: Lang, d: Date): string {
  const parts = fmt(lang, { day: "numeric", month: "short" }).formatToParts(d);
  const of = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${of("day")} ${of("month")}`;
}

/** "5:30 PM": the hour as a phone's clock shows it, in every language. */
export function clockOf(d: Date): string {
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/* ───────────────────────────── the customer's choice ──────────────── */

const KEY = "plnt_lang";
const listeners = new Set<() => void>();

function isLang(v: unknown): v is Lang {
  return v === "en" || v === "hi" || v === "mr";
}

/** The language to start in: what the customer chose before, else the
 *  device's when that is Hindi or Marathi, else English. */
export function startLang(chosen: string | null, device: readonly string[]): Lang {
  if (isLang(chosen)) return chosen;
  for (const tag of device) {
    const base = tag.toLowerCase().split("-")[0];
    if (base === "hi" || base === "mr") return base;
  }
  return "en";
}

function read(): Lang {
  if (typeof window === "undefined") return "en";
  let chosen: string | null = null;
  try {
    chosen = window.localStorage.getItem(KEY);
  } catch {
    // Storage can be closed to the page (a private window): the device decides.
  }
  return startLang(chosen, window.navigator.languages ?? []);
}

export function setLang(lang: Lang): void {
  try {
    window.localStorage.setItem(KEY, lang);
  } catch {
    // Not remembered, then; it still changes for this visit below.
  }
  current = lang;
  listeners.forEach((l) => l());
}

let current: Lang | null = null;

/** The customer's language, and every part of the page that uses it changes
 *  together when they pick another. */
export function useLang(): Lang {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => (current ??= read()),
    () => "en" as Lang,
  );
}
