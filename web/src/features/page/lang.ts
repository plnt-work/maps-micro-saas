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
    en: "A {amount} booking fee, paid now, holds your time. It comes back if you cancel.",
    hi: "अभी दिया गया {amount} बुकिंग शुल्क आपका समय पक्का रखता है। रद्द करने पर यह वापस मिल जाता है।",
    mr: "आत्ता भरलेले {amount} बुकिंग शुल्क तुमची वेळ राखून ठेवते. रद्द केल्यास ते परत मिळते.",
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
    en: "{name} holds a time with a booking fee. Pay it here to confirm; it comes back to you if you cancel.",
    hi: "{name} समय पक्का करने के लिए बुकिंग शुल्क लेता है। पुष्टि के लिए यहाँ भुगतान करें; रद्द करने पर यह वापस मिल जाता है।",
    mr: "{name} वेळ राखून ठेवण्यासाठी बुकिंग शुल्क घेते. नक्की करण्यासाठी इथे भरा; रद्द केल्यास ते परत मिळते.",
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
  // ── the map ──
  searchShops: { en: "Search shops", hi: "दुकानें खोजें", mr: "दुकाने शोधा" },
  searchNear: { en: "Search places near you", hi: "अपने पास की जगहें खोजें", mr: "तुमच्या जवळची ठिकाणे शोधा" },
  speakSearch: { en: "Search by speaking", hi: "बोलकर खोजें", mr: "बोलून शोधा" },
  closeSearch: { en: "Close search", hi: "खोज बंद करें", mr: "शोध बंद करा" },
  tryThese: { en: "Try", hi: "आज़माएँ", mr: "हे पहा" },
  recent: { en: "Recent", hi: "हाल ही में", mr: "अलीकडे" },
  savedPlaces: { en: "Saved", hi: "सहेजी गई जगहें", mr: "जतन केलेली ठिकाणे" },
  yourBookings: { en: "Your bookings", hi: "आपकी बुकिंग", mr: "तुमची बुकिंग" },
  yourAccount: { en: "Your account", hi: "आपका खाता", mr: "तुमचे खाते" },
  notSignedIn: { en: "Not signed in", hi: "साइन इन नहीं है", mr: "साइन इन केलेले नाही" },
  signedInNote: { en: "Signed in with Google", hi: "Google से साइन इन", mr: "Google ने साइन इन" },
  bookingsOnPhone: { en: "Your bookings stay on this phone", hi: "आपकी बुकिंग इसी फ़ोन पर रहती हैं", mr: "तुमच्या बुकिंग याच फोनवर राहतात" },
  yourBusiness: { en: "Your business", hi: "आपका व्यवसाय", mr: "तुमचा व्यवसाय" },
  addBusiness: { en: "Add your business", hi: "अपना व्यवसाय जोड़ें", mr: "तुमचा व्यवसाय जोडा" },
  signIn: { en: "Sign in", hi: "साइन इन करें", mr: "साइन इन करा" },
  signInNote: { en: "For shop owners", hi: "दुकान मालिकों के लिए", mr: "दुकान मालकांसाठी" },
  signOut: { en: "Sign out", hi: "साइन आउट करें", mr: "साइन आउट करा" },
  showMe: { en: "Show where I am", hi: "मैं कहाँ हूँ, दिखाएँ", mr: "मी कुठे आहे ते दाखवा" },
  nearYou: { en: "Near you", hi: "आपके पास", mr: "तुमच्या जवळ" },
  freeSoonest: { en: "Free soonest first", hi: "जो जल्दी खाली, वो पहले", mr: "जे लवकर मोकळे, ते आधी" },
  noMatch: { en: "Nothing here matches all of those.", hi: "यहाँ इन सब से मेल खाता कुछ नहीं है।", mr: "या सगळ्यांशी जुळणारे इथे काही नाही." },
  showAll: { en: "Show all places", hi: "सभी जगहें दिखाएँ", mr: "सगळी ठिकाणे दाखवा" },
  noShopsYet: { en: "No shops on plnt here yet.", hi: "यहाँ अभी plnt पर कोई दुकान नहीं है।", mr: "इथे अजून plnt वर कोणतेही दुकान नाही." },
  chipFree: { en: "Free today", hi: "आज खाली", mr: "आज मोकळे" },
  chipOpen: { en: "Open now", hi: "अभी खुला", mr: "आता उघडे" },
  chipClinics: { en: "Clinics", hi: "क्लिनिक", mr: "क्लिनिक" },
  chipSalons: { en: "Salons", hi: "सैलून", mr: "सलून" },
  chipFood: { en: "Food", hi: "खाना", mr: "जेवण" },
  chipGyms: { en: "Gyms", hi: "जिम", mr: "जिम" },
  chipShops: { en: "Shops", hi: "दुकानें", mr: "दुकाने" },
  tryDoctor: { en: "Doctor free today", hi: "आज खाली डॉक्टर", mr: "आज मोकळे डॉक्टर" },
  tryHair: { en: "Haircut today", hi: "आज बाल कटवाना", mr: "आज केस कापायचे" },
  tryTable: { en: "A table for today", hi: "आज के लिए टेबल", mr: "आजसाठी टेबल" },
  tryOpen: { en: "Open now near you", hi: "अभी खुले, आपके पास", mr: "आता उघडे, तुमच्या जवळ" },
  freeAt: { en: "Free at {time}", hi: "{time} पर खाली", mr: "{time} ला मोकळे" },
  pinFree: { en: "Free {time}", hi: "{time} खाली", mr: "{time} मोकळे" },
  pinTable: { en: "Table {time}", hi: "टेबल {time}", mr: "टेबल {time}" },
  tablesFrom: { en: "Tables free from {time}", hi: "{time} से टेबल खाली", mr: "{time} पासून टेबल मोकळी" },
  freeTodayHead: { en: "Free today", hi: "आज खाली", mr: "आज मोकळे" },
  tablesTodayHead: { en: "Tables free today", hi: "आज खाली टेबल", mr: "आज मोकळी टेबल" },
  noneLeftToday: { en: "No free times left today", hi: "आज कोई समय खाली नहीं बचा", mr: "आज मोकळी वेळ शिल्लक नाही" },
  nReviews: { en: "{n} reviews", hi: "{n} समीक्षाएँ", mr: "{n} परीक्षणे" },
  seePage: { en: "See the full page", hi: "पूरा पेज देखें", mr: "पूर्ण पान पहा" },
  claimShop: {
    en: "Is this your shop? Claim it to add your hours, prices and a Book button.",
    hi: "क्या यह आपकी दुकान है? इसे अपना बनाकर अपना समय, दाम और बुक बटन जोड़ें।",
    mr: "हे तुमचे दुकान आहे का? ते तुमचे करून तुमच्या वेळा, किमती आणि बुक बटण जोडा.",
  },
  claimThisShop: { en: "Claim this shop", hi: "यह दुकान अपनी बनाएँ", mr: "हे दुकान तुमचे करा" },
  save: { en: "Save", hi: "सहेजें", mr: "जतन करा" },
  savedOne: { en: "Saved", hi: "सहेजा गया", mr: "जतन केले" },
  share: { en: "Share", hi: "शेयर करें", mr: "शेअर करा" },
  linkCopied: { en: "Link copied", hi: "लिंक कॉपी हो गया", mr: "लिंक कॉपी झाली" },
  openWord: { en: "Open", hi: "खुला", mr: "उघडे" },
  untilTime: { en: "until {time}", hi: "{time} तक", mr: "{time} पर्यंत" },
  closedWord: { en: "Closed.", hi: "बंद।", mr: "बंद." },
  opensAt: { en: "Opens at {time}", hi: "{time} पर खुलेगा", mr: "{time} ला उघडेल" },
  opensDayAt: { en: "Opens {day} at {time}", hi: "{day} {time} पर खुलेगा", mr: "{day} {time} ला उघडेल" },
  inMinutes: { en: "in {n} minutes", hi: "{n} मिनट में", mr: "{n} मिनिटांत" },
  // ── the shop's page ──
  backToMap: { en: "Back to the map", hi: "नक्शे पर वापस", mr: "नकाशावर परत" },
  saveThis: { en: "Save this place", hi: "यह जगह सहेजें", mr: "हे ठिकाण जतन करा" },
  sharePage: { en: "Share this page", hi: "यह पेज शेयर करें", mr: "हे पान शेअर करा" },
  reviewsOnGoogle: { en: "{n} reviews on Google", hi: "Google पर {n} समीक्षाएँ", mr: "Google वर {n} परीक्षणे" },
  runByItself: {
    en: "Run by the business itself. plnt checked that it is theirs.",
    hi: "यह पेज खुद व्यवसाय चलाता है। plnt ने जाँचा है कि यह उन्हीं का है।",
    mr: "हे पान व्यवसाय स्वतः चालवतो. हे त्यांचेच आहे हे plnt ने तपासले आहे.",
  },
  freeTodayOn: { en: "Free today, {day}", hi: "आज खाली, {day}", mr: "आज मोकळे, {day}" },
  moreTimes: { en: "More times", hi: "और समय", mr: "आणखी वेळा" },
  otherDays: { en: "See other days", hi: "दूसरे दिन देखें", mr: "दुसरे दिवस पहा" },
  payThere: { en: "You pay there. Nothing to pay now.", hi: "भुगतान वहीं करें। अभी कुछ नहीं देना है।", mr: "पैसे तिथेच द्या. आत्ता काही भरायचे नाही." },
  alsoClosed: { en: "Also closed on {dates}.", hi: "{dates} को भी बंद।", mr: "{dates} रोजी देखील बंद." },
  askElse: { en: "Ask {name} something else", hi: "{name} से कुछ और पूछें", mr: "{name} ला आणखी काही विचारा" },
  askShop: { en: "Ask {name} a question", hi: "{name} से कुछ पूछें", mr: "{name} ला काही विचारा" },
  answersFrom: {
    en: "Answers come from this page, or from {name} itself.",
    hi: "जवाब इसी पेज से, या खुद {name} से आते हैं।",
    mr: "उत्तरे याच पानावरून किंवा स्वतः {name} कडून येतात.",
  },
  madeWith: { en: "This page is made with plnt.", hi: "यह पेज plnt से बना है।", mr: "हे पान plnt ने बनवले आहे." },
  makeYours: { en: "Make a page for your shop", hi: "अपनी दुकान का पेज बनाएँ", mr: "तुमच्या दुकानाचे पान बनवा" },
  notOnPlnt: { en: "This page is not on plnt.", hi: "यह पेज plnt पर नहीं है।", mr: "हे पान plnt वर नाही." },
  toMap: { en: "See shops on the map", hi: "नक्शे पर दुकानें देखें", mr: "नकाशावर दुकाने पहा" },
  pageFailed: { en: "The page did not load.", hi: "पेज नहीं खुल पाया।", mr: "पान उघडले नाही." },
  posterScan: {
    en: "Scan with your phone camera to book a time or ask a question.",
    hi: "समय बुक करने या कुछ पूछने के लिए फ़ोन के कैमरे से स्कैन करें।",
    mr: "वेळ बुक करण्यासाठी किंवा काही विचारण्यासाठी फोनच्या कॅमेऱ्याने स्कॅन करा.",
  },
  posterScanAsk: {
    en: "Scan with your phone camera to see our page and ask a question.",
    hi: "हमारा पेज देखने और कुछ पूछने के लिए फ़ोन के कैमरे से स्कैन करें।",
    mr: "आमचे पान पाहण्यासाठी आणि काही विचारण्यासाठी फोनच्या कॅमेऱ्याने स्कॅन करा.",
  },
  posterPrint: { en: "Print", hi: "प्रिंट करें", mr: "प्रिंट करा" },
  // ── booking ──
  visitWord: { en: "Visit", hi: "विज़िट", mr: "भेट" },
  doneWord: { en: "Done", hi: "हो गया", mr: "झाले" },
  timeWord: { en: "Time", hi: "समय", mr: "वेळ" },
  bookingFor: { en: "Booking for", hi: "किसके लिए", mr: "कोणासाठी" },
  nameWord: { en: "Name", hi: "नाम", mr: "नाव" },
  phoneWord: { en: "Phone", hi: "फ़ोन", mr: "फोन" },
  emailWord: { en: "Email", hi: "ईमेल", mr: "ईमेल" },
  forConfirmation: { en: "For the confirmation", hi: "पुष्टि के लिए", mr: "खात्रीसाठी" },
  answerQuestion: { en: "Answer {name}'s question", hi: "{name} के सवाल का जवाब दें", mr: "{name} च्या प्रश्नाचे उत्तर द्या" },
  addDetails: { en: "Add your name and phone", hi: "अपना नाम और फ़ोन लिखें", mr: "तुमचे नाव आणि फोन लिहा" },
  nothingUntilBook: {
    en: "Nothing is booked until you tap Book.",
    hi: "जब तक आप बुक नहीं दबाते, कुछ बुक नहीं होता।",
    mr: "तुम्ही बुक दाबेपर्यंत काहीही बुक होत नाही.",
  },
  payThereCancel: {
    en: "Pay there. You can cancel from Your bookings.",
    hi: "भुगतान वहीं करें। Your bookings से रद्द कर सकते हैं।",
    mr: "पैसे तिथेच द्या. Your bookings मधून रद्द करू शकता.",
  },
  speakInstead: { en: "Say it instead of typing", hi: "लिखने के बजाय बोलें", mr: "लिहिण्याऐवजी बोला" },
  people: { en: "People", hi: "लोग", mr: "व्यक्ती" },
  peopleCount: { en: "{n} people", hi: "{n} लोग", mr: "{n} व्यक्ती" },
  onePerson: { en: "1 person", hi: "1 व्यक्ति", mr: "1 व्यक्ती" },
  fewerPeople: { en: "One fewer", hi: "एक कम", mr: "एक कमी" },
  morePeople: { en: "One more", hi: "एक और", mr: "आणखी एक" },
  wholeMonth: { en: "Show the whole month", hi: "पूरा महीना दिखाएँ", mr: "पूर्ण महिना दाखवा" },
  oneWeek: { en: "Show one week", hi: "एक हफ़्ता दिखाएँ", mr: "एक आठवडा दाखवा" },
  calBack: { en: "Earlier dates", hi: "पहले की तारीखें", mr: "आधीच्या तारखा" },
  calOn: { en: "Later dates", hi: "बाद की तारीखें", mr: "नंतरच्या तारखा" },
  morning: { en: "Morning", hi: "सुबह", mr: "सकाळ" },
  afternoon: { en: "Afternoon", hi: "दोपहर", mr: "दुपार" },
  evening: { en: "Evening", hi: "शाम", mr: "संध्याकाळ" },
  continueWord: { en: "Continue", hi: "आगे बढ़ें", mr: "पुढे जा" },
  askName: { en: "What name should the booking be under?", hi: "बुकिंग किस नाम से करें?", mr: "बुकिंग कोणत्या नावाने करायचे?" },
  askPhone: {
    en: "Your phone number? Only {name} sees it, to reach you about this visit.",
    hi: "आपका फ़ोन नंबर? इसे सिर्फ़ {name} देखेगा, इस विज़िट के बारे में बात करने के लिए।",
    mr: "तुमचा फोन नंबर? तो फक्त {name} ला दिसेल, या भेटीबद्दल संपर्क साधण्यासाठी.",
  },
  phoneShort: {
    en: "Check the number and send it again. After +91 it has 10 digits.",
    hi: "नंबर जाँचकर फिर से भेजें। +91 के बाद 10 अंक होते हैं।",
    mr: "नंबर तपासून पुन्हा पाठवा. +91 नंतर 10 अंक असतात.",
  },
  bookingForMe: { en: "Booking for {name}, {phone}.", hi: "{name}, {phone} के लिए बुकिंग।", mr: "{name}, {phone} यांच्यासाठी बुकिंग." },
  someoneElse: { en: "Someone else", hi: "किसी और के लिए", mr: "दुसऱ्या कोणासाठी" },
  skipWord: { en: "Skip", hi: "छोड़ें", mr: "वगळा" },
  skipped: { en: "Skipped", hi: "छोड़ दिया", mr: "वगळले" },
  typeAnswer: { en: "Type your answer", hi: "अपना जवाब लिखें", mr: "तुमचे उत्तर लिहा" },
  changeAnswer: { en: "Change this answer", hi: "यह जवाब बदलें", mr: "हे उत्तर बदला" },
  allSet: {
    en: "That is all {name} needs. Tap Book to send it.",
    hi: "{name} को बस इतना ही चाहिए। भेजने के लिए बुक दबाएँ।",
    mr: "{name} ला एवढेच हवे. पाठवण्यासाठी बुक दाबा.",
  },
  timeGone: {
    en: "Someone just took that time. Pick another one.",
    hi: "वह समय अभी किसी और ने ले लिया। दूसरा चुनें।",
    mr: "ती वेळ नुकतीच दुसऱ्याने घेतली. दुसरी निवडा.",
  },
  pickAnotherTime: { en: "Pick another time", hi: "दूसरा समय चुनें", mr: "दुसरी वेळ निवडा" },
  feeShort: { en: "{amount} to book", hi: "बुक करने के {amount}", mr: "बुक करण्यासाठी {amount}" },
  sampleShop: { en: "Sample", hi: "नमूना", mr: "नमुना" },
  sampleNote: {
    en: "A sample page for trying plnt. Bookings made here do not reach the business.",
    hi: "plnt आज़माने के लिए एक नमूना पेज। यहाँ की गई बुकिंग इस व्यवसाय तक नहीं पहुँचती।",
    mr: "plnt वापरून पाहण्यासाठी एक नमुना पेज. इथे केलेली बुकिंग या व्यवसायापर्यंत पोहोचत नाही.",
  },
  listening: { en: "Listening. Speak in any language.", hi: "सुन रहे हैं। किसी भी भाषा में बोलें।", mr: "ऐकत आहोत. कोणत्याही भाषेत बोला." },
  bookedWord: { en: "Booked", hi: "बुक हो गया", mr: "बुक झाले" },
  yourVisit: { en: "Your visit", hi: "आपकी विज़िट", mr: "तुमची भेट" },
  inYourBookings: {
    en: "It is in Your bookings on this phone. Change or cancel it there.",
    hi: "यह इस फ़ोन पर Your bookings में है। वहीं से बदलें या रद्द करें।",
    mr: "हे या फोनवर Your bookings मध्ये आहे. तिथूनच बदला किंवा रद्द करा.",
  },
  changeTimeTitle: { en: "Change the time", hi: "समय बदलें", mr: "वेळ बदला" },
  moveTo: { en: "Move to {day}, {time}", hi: "{day}, {time} पर बदलें", mr: "{day}, {time} ला बदला" },
  movedTo: { en: "Moved to {day}, {time}", hi: "{day}, {time} पर बदल दिया", mr: "{day}, {time} ला बदलले" },
  // ── asking ──
  bookVisit: { en: "Book a visit", hi: "विज़िट बुक करें", mr: "भेट बुक करा" },
  answersRightAway: { en: "Answers right away", hi: "तुरंत जवाब देता है", mr: "लगेच उत्तर देते" },
  askNote: {
    en: "Answers come from {name}'s page. Anything the page does not say goes to {name}, and the reply comes here.",
    hi: "जवाब {name} के पेज से आते हैं। जो पेज पर नहीं है वह {name} को जाता है, और जवाब यहीं आता है।",
    mr: "उत्तरे {name} च्या पानावरून येतात. पानावर जे नाही ते {name} कडे जाते, आणि उत्तर इथेच येते.",
  },
  askHello: {
    en: "Namaste. Ask about fees, timings or booking. English, हिंदी or मराठी, any is fine.",
    hi: "नमस्ते। फ़ीस, समय या बुकिंग के बारे में पूछें। English, हिंदी या मराठी, कोई भी चलेगी।",
    mr: "नमस्कार. फी, वेळा किंवा बुकिंगबद्दल विचारा. English, हिंदी किंवा मराठी, कोणतीही चालेल.",
  },
  messageOrMic: { en: "Message, or tap the mic", hi: "संदेश लिखें, या माइक दबाएँ", mr: "संदेश लिहा, किंवा माइक दाबा" },
  messageTo: { en: "Message {name}", hi: "{name} को संदेश", mr: "{name} ला संदेश" },
  sendWord: { en: "Send", hi: "भेजें", mr: "पाठवा" },
  speakQuestion: { en: "Speak your question", hi: "अपना सवाल बोलें", mr: "तुमचा प्रश्न बोला" },
  spokenWord: { en: "Spoken", hi: "बोला गया", mr: "बोललेले" },
  freeTodayTap: { en: "Free today, tap one to book", hi: "आज खाली, बुक करने के लिए एक दबाएँ", mr: "आज मोकळे, बुक करण्यासाठी एक दाबा" },
  callName: { en: "Call {name}", hi: "{name} को कॉल करें", mr: "{name} ला कॉल करा" },
  reconnecting: { en: "Not connected. Trying again.", hi: "संपर्क नहीं है। फिर कोशिश हो रही है।", mr: "संपर्क नाही. पुन्हा प्रयत्न सुरू आहे." },
  // ── your bookings ──
  comingUp: { en: "Coming up", hi: "आने वाली", mr: "येणाऱ्या" },
  earlier: { en: "Earlier", hi: "पहले की", mr: "आधीच्या" },
  wentTag: { en: "Went", hi: "गए थे", mr: "गेलात" },
  cancelledTag: { en: "Cancelled", hi: "रद्द", mr: "रद्द" },
  missedTag: { en: "Missed", hi: "नहीं गए", mr: "चुकले" },
  changeTime: { en: "Change time", hi: "समय बदलें", mr: "वेळ बदला" },
  cancelVisit: { en: "Cancel visit", hi: "विज़िट रद्द करें", mr: "भेट रद्द करा" },
  keepIt: { en: "Keep it", hi: "रहने दें", mr: "राहू द्या" },
  cancelWhen: { en: "Cancel {when}?", hi: "{when} रद्द करें?", mr: "{when} रद्द करायची?" },
  isTold: {
    en: "{name} is told. You can book again any time.",
    hi: "{name} को बता दिया जाएगा। आप कभी भी फिर बुक कर सकते हैं।",
    mr: "{name} ला कळवले जाईल. तुम्ही कधीही पुन्हा बुक करू शकता.",
  },
  cancelledToast: { en: "Cancelled. {name} is told", hi: "रद्द हो गया। {name} को बता दिया", mr: "रद्द झाले. {name} ला कळवले" },
  bookAgain: { en: "Book again", hi: "फिर बुक करें", mr: "पुन्हा बुक करा" },
  reviewGoogle: { en: "Review on Google", hi: "Google पर रिव्यू लिखें", mr: "Google वर रिव्ह्यू लिहा" },
  bookingsCome: {
    en: "Bookings made on any plnt page come here.",
    hi: "किसी भी plnt पेज पर की गई बुकिंग यहाँ आती हैं।",
    mr: "कोणत्याही plnt पानावर केलेली बुकिंग इथे येते.",
  },
  noBookingsYet: {
    en: "No bookings yet. Shops you book on the map show up here.",
    hi: "अभी कोई बुकिंग नहीं। नक्शे पर बुक की गई दुकानें यहाँ दिखेंगी।",
    mr: "अजून बुकिंग नाही. नकाशावर बुक केलेली दुकाने इथे दिसतील.",
  },
  depositPaid: { en: "Booking fee paid", hi: "बुकिंग शुल्क दिया गया", mr: "बुकिंग शुल्क भरले" },
  depositUnpaid: { en: "Booking fee not paid", hi: "बुकिंग शुल्क नहीं दिया", mr: "बुकिंग शुल्क भरले नाही" },
  // ── a booking fee ──
  depositOff: {
    en: "Paying a booking fee does not work right now. Nothing was paid.",
    hi: "अभी बुकिंग शुल्क नहीं दिया जा सकता। कोई भुगतान नहीं हुआ।",
    mr: "आत्ता बुकिंग शुल्क भरता येत नाही. काहीही भरले गेले नाही.",
  },
  payAmount: { en: "Pay {amount}", hi: "{amount} भरें", mr: "{amount} भरा" },
  paying: { en: "Paying", hi: "भुगतान हो रहा है", mr: "पैसे भरत आहे" },
  paidThroughStripe: {
    en: "Paid through Stripe. {name} never sees your card.",
    hi: "भुगतान Stripe से होता है। {name} आपका कार्ड कभी नहीं देखता।",
    mr: "पैसे Stripe मार्फत भरले जातात. {name} ला तुमचे कार्ड कधीच दिसत नाही.",
  },
  payFailed: { en: "The payment did not go through. Try again.", hi: "भुगतान नहीं हुआ। फिर कोशिश करें।", mr: "पैसे भरले गेले नाहीत. पुन्हा प्रयत्न करा." },
  payNotConfirmed: {
    en: "The payment went through but the booking did not confirm. Call {name}.",
    hi: "भुगतान हो गया पर बुकिंग पक्की नहीं हुई। {name} को कॉल करें।",
    mr: "पैसे भरले गेले पण बुकिंग नक्की झाली नाही. {name} ला कॉल करा.",
  },
  // ── moving a booking ──
  nothingUntilMove: { en: "Nothing changes until you tap Move.", hi: "जब तक आप बदलें नहीं दबाते, कुछ नहीं बदलता।", mr: "तुम्ही बदला दाबेपर्यंत काहीही बदलत नाही." },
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
  Reserve: { hi: "रिज़र्व करें", mr: "राखून ठेवा" },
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
  "say how many people the booking is for": {
    hi: "बताएँ कि बुकिंग कितने लोगों के लिए है",
    mr: "बुकिंग किती व्यक्तींसाठी आहे ते सांगा",
  },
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

/** "December 2026" */
export const monthYear = (lang: Lang, d: Date) => fmt(lang, { month: "long", year: "numeric" }).format(d);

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
