// Step-by-step guides ("How do I…?"), in English, Malayalam, Hindi and Arabic.
// Each step opens its page (if needed), highlights one thing (`target`, a CSS selector) and says what to do.
// `next: 'click'` = tapping the highlighted thing moves on. A step without a target (or whose target is not on
// screen) shows its text in the middle. The guide ids are also in api/_lib/guides.js (Farah's "Show me").
import type { PageFile } from './pages';

export type Lang = 'en' | 'ml' | 'hi' | 'ar';
export type T = Record<Lang, string>;
export type Step = { page: PageFile; search?: string; target?: string; text: T; next?: 'click' };
export type Guide = { id: string; title: T; icon: string; who?: 'manager' | 'admin' | 'office'; steps: Step[] };

export const LANGS: [Lang, string][] = [['en', 'English'], ['ml', 'മലയാളം'], ['hi', 'हिन्दी'], ['ar', 'العربية']];

export const UI: Record<string, T> = {
    help: { en: 'How do I…?', ml: 'എങ്ങനെ ചെയ്യാം…?', hi: 'कैसे करें…?', ar: 'كيف أقوم بـ…؟' },
    here: { en: 'On this page', ml: 'ഈ പേജിൽ', hi: 'इस पेज पर', ar: 'في هذه الصفحة' },
    all: { en: 'All guides', ml: 'എല്ലാ ഗൈഡുകളും', hi: 'सभी गाइड', ar: 'كل الأدلة' },
    search: { en: 'Search: book, payment, leave…', ml: 'തിരയുക: ബുക്കിംഗ്, പേയ്മെന്റ്, ലീവ്…', hi: 'खोजें: बुकिंग, पेमेंट, छुट्टी…', ar: 'ابحث: حجز، دفع، إجازة…' },
    ask: { en: "Can't find it? Ask Farah", ml: 'കിട്ടിയില്ലേ? ഫറയോട് ചോദിക്കൂ', hi: 'नहीं मिला? फ़राह से पूछें', ar: 'لم تجده؟ اسأل فرح' },
    next: { en: 'Next', ml: 'അടുത്തത്', hi: 'आगे', ar: 'التالي' },
    back: { en: 'Back', ml: 'പിന്നോട്ട്', hi: 'पीछे', ar: 'رجوع' },
    done: { en: 'Done', ml: 'കഴിഞ്ഞു', hi: 'हो गया', ar: 'تم' },
    close: { en: 'Close', ml: 'അടയ്ക്കുക', hi: 'बंद करें', ar: 'إغلاق' },
    step: { en: 'Step', ml: 'ഘട്ടം', hi: 'चरण', ar: 'الخطوة' },
    of: { en: 'of', ml: '/', hi: '/', ar: 'من' },
    tap: { en: 'Tap the highlighted part to go on', ml: 'തുടരാൻ ഹൈലൈറ്റ് ചെയ്ത ഭാഗം അമർത്തുക', hi: 'आगे बढ़ने के लिए चमकते हिस्से पर टैप करें', ar: 'اضغط على الجزء المضيء للمتابعة' },
    show: { en: 'Show me', ml: 'കാണിച്ചു തരൂ', hi: 'मुझे दिखाओ', ar: 'أرني' },
    steps: { en: 'steps', ml: 'ഘട്ടങ്ങൾ', hi: 'चरण', ar: 'خطوات' }
};

const t = (en: string, ml: string, hi: string, ar: string): T => ({ en, ml, hi, ar });

export const GUIDES: Guide[] = [
    { id: 'book', icon: '📦', title: t('Book a shipment', 'ഒരു ഷിപ്പ്മെന്റ് ബുക്ക് ചെയ്യാം', 'शिपमेंट बुक करें', 'حجز شحنة'), steps: [
        { page: 'booking.html', target: '[data-guide="b-cargo"]', text: t('First choose what is sent and where it goes.', 'ആദ്യം എന്താണ് അയക്കുന്നതെന്നും എവിടേക്കാണെന്നും തിരഞ്ഞെടുക്കുക.', 'पहले चुनें कि क्या भेजना है और कहाँ भेजना है।', 'اختر أولاً نوع الشحنة ووجهتها.') },
        { page: 'booking.html', target: '[data-guide="b-sender"]', text: t('Sender: type the phone number. A known customer fills in by itself; for a new one type the name and ID.', 'അയക്കുന്നയാൾ: ഫോൺ നമ്പർ ടൈപ്പ് ചെയ്യുക. പഴയ കസ്റ്റമർ ആണെങ്കിൽ വിവരങ്ങൾ തനിയെ വരും; പുതിയ ആളാണെങ്കിൽ പേരും ഐഡിയും നൽകുക.', 'भेजने वाला: फ़ोन नंबर लिखें। पुराना ग्राहक हो तो जानकारी अपने-आप भर जाएगी; नया हो तो नाम और आईडी लिखें।', 'المرسل: اكتب رقم الهاتف. بيانات العميل المعروف تظهر تلقائياً؛ وللعميل الجديد اكتب الاسم ورقم الهوية.') },
        { page: 'booking.html', target: '[data-guide="b-receiver"]', text: t('Receiver: name, phone and the full address with PIN code.', 'സ്വീകരിക്കുന്നയാൾ: പേര്, ഫോൺ, പിൻ കോഡ് ഉൾപ്പെടെ മുഴുവൻ വിലാസം.', 'पाने वाला: नाम, फ़ोन और पिन कोड सहित पूरा पता।', 'المستلم: الاسم والهاتف والعنوان الكامل مع الرمز البريدي.') },
        { page: 'booking.html', target: '[data-guide="b-boxes"]', text: t('One line per box: weight and size. Tap “Add box” for more boxes.', 'ഓരോ പെട്ടിക്കും ഒരു വരി: ഭാരവും അളവും. കൂടുതൽ പെട്ടികൾക്ക് “Add box” അമർത്തുക.', 'हर डिब्बे के लिए एक लाइन: वज़न और नाप। और डिब्बों के लिए “Add box” दबाएँ।', 'سطر لكل صندوق: الوزن والمقاس. اضغط “Add box” لإضافة صناديق أخرى.') },
        { page: 'booking.html', target: '[data-guide="b-charges"]', text: t('Check the price. Add packing or other charges if needed.', 'വില പരിശോധിക്കുക. ആവശ്യമെങ്കിൽ പാക്കിംഗ് അല്ലെങ്കിൽ മറ്റ് ചാർജുകൾ ചേർക്കുക.', 'क़ीमत जाँचें। ज़रूरत हो तो पैकिंग या दूसरे चार्ज जोड़ें।', 'راجع السعر. أضف رسوم التغليف أو غيرها إذا لزم.') },
        { page: 'booking.html', target: '#payStatus', text: t('Did the customer pay? Choose Not paid yet, Paid in full or Part paid — and how (cash, card, bank).', 'കസ്റ്റമർ പണം നൽകിയോ? Not paid yet, Paid in full അല്ലെങ്കിൽ Part paid തിരഞ്ഞെടുക്കുക — എങ്ങനെ (ക്യാഷ്, കാർഡ്, ബാങ്ക്) എന്നും.', 'क्या ग्राहक ने पैसे दिए? Not paid yet, Paid in full या Part paid चुनें — और कैसे (कैश, कार्ड, बैंक)।', 'هل دفع العميل؟ اختر Not paid yet أو Paid in full أو Part paid — وطريقة الدفع (نقداً، بطاقة، تحويل).') },
        { page: 'booking.html', target: '#bookBtn', text: t('Tap “Review & book”, check everything, then confirm. Print the label and stick it on each box.', '“Review & book” അമർത്തുക, എല്ലാം പരിശോധിച്ച് ഉറപ്പിക്കുക. ലേബൽ പ്രിന്റ് ചെയ്ത് ഓരോ പെട്ടിയിലും ഒട്ടിക്കുക.', '“Review & book” दबाएँ, सब जाँचें, फिर पक्का करें। लेबल प्रिंट करके हर डिब्बे पर चिपकाएँ।', 'اضغط “Review & book”، راجع كل شيء ثم أكّد. اطبع الملصق وألصقه على كل صندوق.') }
    ] },
    { id: 'status', icon: '🔄', title: t('Update shipment status', 'ഷിപ്പ്മെന്റ് സ്റ്റാറ്റസ് മാറ്റാം', 'शिपमेंट का स्टेटस बदलें', 'تحديث حالة الشحنة'), steps: [
        { page: 'status-update.html', target: '#scanInput', text: t('Scan each box, or type the AWB and press Enter. You can add many.', 'ഓരോ പെട്ടിയും സ്കാൻ ചെയ്യുക, അല്ലെങ്കിൽ AWB ടൈപ്പ് ചെയ്ത് Enter അമർത്തുക. ഒരുപാട് എണ്ണം ചേർക്കാം.', 'हर डिब्बा स्कैन करें, या AWB लिखकर Enter दबाएँ। कई जोड़ सकते हैं।', 'امسح كل صندوق، أو اكتب رقم AWB واضغط Enter. يمكنك إضافة عدة شحنات.') },
        { page: 'status-update.html', target: '#batchRows', text: t('This is your list. A red line has a problem — remove it or check it.', 'ഇതാണ് നിങ്ങളുടെ ലിസ്റ്റ്. ചുവന്ന വരിക്ക് പ്രശ്നമുണ്ട് — അത് മാറ്റുക അല്ലെങ്കിൽ പരിശോധിക്കുക.', 'यह आपकी सूची है। लाल लाइन में दिक़्क़त है — उसे हटाएँ या जाँचें।', 'هذه قائمتك. السطر الأحمر فيه مشكلة — احذفه أو تحقق منه.') },
        { page: 'status-update.html', target: '#statusSelect', text: t('Choose the new status. Some ask for more below (agent, docket number, remark).', 'പുതിയ സ്റ്റാറ്റസ് തിരഞ്ഞെടുക്കുക. ചിലതിന് താഴെ കൂടുതൽ വിവരങ്ങൾ വേണം (ഏജന്റ്, ഡോക്കറ്റ് നമ്പർ, റിമാർക്ക്).', 'नया स्टेटस चुनें। कुछ में नीचे और जानकारी चाहिए (एजेंट, डॉकेट नंबर, रिमार्क)।', 'اختر الحالة الجديدة. بعضها يطلب تفاصيل بالأسفل (الوكيل، رقم البوليصة، ملاحظة).') },
        { page: 'status-update.html', target: '#updateBtn', text: t('Tap Update. Every shipment in the list changes at once.', 'Update അമർത്തുക. ലിസ്റ്റിലെ എല്ലാ ഷിപ്പ്മെന്റുകളും ഒരുമിച്ച് മാറും.', 'Update दबाएँ। सूची के सभी शिपमेंट एक साथ बदल जाएँगे।', 'اضغط Update. تتغير كل الشحنات في القائمة مرة واحدة.') }
    ] },
    { id: 'stock', icon: '📤', title: t('Send cargo out of stock', 'കാർഗോ സ്റ്റോക്കിൽ നിന്ന് അയക്കാം', 'कार्गो स्टॉक से बाहर भेजें', 'إخراج البضاعة من المخزون'), steps: [
        { page: 'stock.html', target: '[data-tab="waiting"]', text: t('Waiting is the cargo that is here and not in a load.', 'ഇവിടെയുള്ളതും ലോഡിൽ ചേർക്കാത്തതുമായ കാർഗോ ആണ് Waiting.', 'Waiting में वह कार्गो है जो यहाँ है और किसी लोड में नहीं है।', 'Waiting هي البضاعة الموجودة هنا وليست ضمن حمولة.') },
        { page: 'stock.html', target: '#stockScan', text: t('Scan the boxes that are leaving, or tick them in the list. Then tap “Sent out” in the dark bar and choose who takes them.', 'പോകുന്ന പെട്ടികൾ സ്കാൻ ചെയ്യുക, അല്ലെങ്കിൽ ലിസ്റ്റിൽ ടിക്ക് ചെയ്യുക. പിന്നെ താഴെയുള്ള കറുത്ത ബാറിൽ “Sent out” അമർത്തി ആരാണ് കൊണ്ടുപോകുന്നതെന്ന് തിരഞ്ഞെടുക്കുക.', 'जाने वाले बॉक्स स्कैन करें या सूची में टिक करें। फिर नीचे की काली पट्टी में “Sent out” दबाएँ और चुनें कि कौन ले जा रहा है।', 'امسح الصناديق المغادرة أو حددها في القائمة، ثم اضغط “Sent out” في الشريط الداكن واختر من سيأخذها.') },
        { page: 'stock.html', target: '[data-tab="load"]', text: t('A whole load is sent out here, with one tap on its line.', 'ഒരു ലോഡ് മുഴുവനായി ഇവിടെ നിന്ന്, അതിന്റെ വരിയിലെ ഒരു ബട്ടൺ അമർത്തി അയക്കാം.', 'पूरा लोड यहाँ से, उसकी लाइन पर एक टैप से भेजा जाता है।', 'تُرسل الحمولة كاملة من هنا بضغطة واحدة على سطرها.') }
    ] },
    { id: 'pay', icon: '💵', title: t('Record a payment', 'പേയ്മെന്റ് രേഖപ്പെടുത്താം', 'पेमेंट दर्ज करें', 'تسجيل دفعة'), steps: [
        { page: 'super-dashboard.html', target: '#quickBtn', next: 'click', text: t('Tap the + button at the top right (it is on every page).', 'മുകളിൽ വലതുവശത്തുള്ള + ബട്ടൺ അമർത്തുക (എല്ലാ പേജിലും ഉണ്ട്).', 'ऊपर दाईं ओर + बटन दबाएँ (यह हर पेज पर है)।', 'اضغط زر + في أعلى اليمين (موجود في كل صفحة).') },
        { page: 'super-dashboard.html', target: '[data-quick="pay"]', next: 'click', text: t('Tap “Record payment”.', '“Record payment” അമർത്തുക.', '“Record payment” दबाएँ।', 'اضغط “Record payment”.') },
        { page: 'super-dashboard.html', target: '#quickAwb', text: t('Type or scan the AWB number, then tap Next.', 'AWB നമ്പർ ടൈപ്പ് ചെയ്യുക അല്ലെങ്കിൽ സ്കാൻ ചെയ്യുക, പിന്നെ Next അമർത്തുക.', 'AWB नंबर लिखें या स्कैन करें, फिर Next दबाएँ।', 'اكتب أو امسح رقم AWB ثم اضغط Next.') },
        { page: 'super-dashboard.html', text: t('Enter the amount (full or part), choose cash, card or bank, and save. The receipt is made for you.', 'തുക നൽകുക (മുഴുവനോ ഭാഗികമോ), ക്യാഷ്, കാർഡ് അല്ലെങ്കിൽ ബാങ്ക് തിരഞ്ഞെടുത്ത് സേവ് ചെയ്യുക. രസീത് തനിയെ ഉണ്ടാകും.', 'रक़म लिखें (पूरी या कुछ), कैश, कार्ड या बैंक चुनें और सेव करें। रसीद अपने-आप बन जाएगी।', 'أدخل المبلغ (كاملاً أو جزءاً)، اختر نقداً أو بطاقة أو تحويلاً، ثم احفظ. يُنشأ الإيصال تلقائياً.') }
    ] },
    { id: 'find', icon: '🔍', title: t('Find a shipment', 'ഒരു ഷിപ്പ്മെന്റ് കണ്ടെത്താം', 'शिपमेंट ढूँढें', 'البحث عن شحنة'), steps: [
        { page: 'shipments.html', target: '#search, #findBtn', text: t('Type the AWB, a name or a phone number.', 'AWB, പേര് അല്ലെങ്കിൽ ഫോൺ നമ്പർ ടൈപ്പ് ചെയ്യുക.', 'AWB, नाम या फ़ोन नंबर लिखें।', 'اكتب رقم AWB أو الاسم أو رقم الهاتف.') },
        { page: 'shipments.html', target: '#rows', text: t('Tap a shipment to open its card: tracking, print, payment, packing list.', 'ഒരു ഷിപ്പ്മെന്റ് അമർത്തിയാൽ അതിന്റെ കാർഡ് തുറക്കും: ട്രാക്കിംഗ്, പ്രിന്റ്, പേയ്മെന്റ്, പാക്കിംഗ് ലിസ്റ്റ്.', 'शिपमेंट पर टैप करें, उसका कार्ड खुलेगा: ट्रैकिंग, प्रिंट, पेमेंट, पैकिंग लिस्ट।', 'اضغط على الشحنة لفتح بطاقتها: التتبع، الطباعة، الدفع، قائمة التعبئة.') }
    ] },
    { id: 'pickup', icon: '🚚', title: t('Add a pickup request', 'പിക്കപ്പ് അഭ്യർത്ഥന ചേർക്കാം', 'पिकअप रिक्वेस्ट जोड़ें', 'إضافة طلب استلام'), steps: [
        { page: 'pickups.html', target: '#newPickupBtn', next: 'click', text: t('Tap “New pickup”.', '“New pickup” അമർത്തുക.', '“New pickup” दबाएँ।', 'اضغط “New pickup”.') },
        { page: 'pickups.html', target: '#pkName', text: t('Customer name and phone number.', 'കസ്റ്റമറുടെ പേരും ഫോൺ നമ്പറും.', 'ग्राहक का नाम और फ़ोन नंबर।', 'اسم العميل ورقم هاتفه.') },
        { page: 'pickups.html', target: '#pkAddr', text: t('Where to collect from: address and city.', 'എവിടെ നിന്ന് എടുക്കണം: വിലാസവും നഗരവും.', 'कहाँ से उठाना है: पता और शहर।', 'مكان الاستلام: العنوان والمدينة.') },
        { page: 'pickups.html', target: '#pkDate', text: t('Choose the day and the time slot.', 'ദിവസവും സമയവും തിരഞ്ഞെടുക്കുക.', 'दिन और समय चुनें।', 'اختر اليوم والوقت.') },
        { page: 'pickups.html', target: '#pkSave', text: t('Save. A manager gives it to a driver; the driver sees it in “My pickups”.', 'സേവ് ചെയ്യുക. മാനേജർ ഇത് ഒരു ഡ്രൈവർക്ക് നൽകും; ഡ്രൈവർ “My pickups”-ൽ കാണും.', 'सेव करें। मैनेजर इसे ड्राइवर को देगा; ड्राइवर इसे “My pickups” में देखेगा।', 'احفظ. يسنده المدير إلى سائق، ويراه السائق في “My pickups”.') }
    ] },
    { id: 'deliver', icon: '✅', title: t('Send out and deliver', 'ഡെലിവറിക്ക് അയച്ച് കൈമാറാം', 'डिलीवरी पर भेजें और सौंपें', 'الإرسال والتسليم'), steps: [
        { page: 'delivery.html', target: '[data-tab="ready"]', next: 'click', text: t('Open “To dispatch”: shipments ready to go out.', '“To dispatch” തുറക്കുക: പുറത്തേക്ക് പോകാൻ തയ്യാറായ ഷിപ്പ്മെന്റുകൾ.', '“To dispatch” खोलें: बाहर जाने को तैयार शिपमेंट।', 'افتح “To dispatch”: الشحنات الجاهزة للخروج.') },
        { page: 'delivery.html', target: '#readyRows', text: t('Tick the shipments for one driver, then tap “Send out” and choose the driver.', 'ഒരു ഡ്രൈവർക്കുള്ള ഷിപ്പ്മെന്റുകൾ ടിക്ക് ചെയ്യുക, പിന്നെ “Send out” അമർത്തി ഡ്രൈവറെ തിരഞ്ഞെടുക്കുക.', 'एक ड्राइवर के शिपमेंट पर टिक करें, फिर “Send out” दबाकर ड्राइवर चुनें।', 'حدد شحنات سائق واحد، ثم اضغط “Send out” واختر السائق.') },
        { page: 'delivery.html', target: '[data-tab="out"]', next: 'click', text: t('When it is handed over, open “Out for delivery”.', 'കൈമാറിയാൽ “Out for delivery” തുറക്കുക.', 'सौंपने के बाद “Out for delivery” खोलें।', 'عند التسليم افتح “Out for delivery”.') },
        { page: 'delivery.html', search: '?tab=out', text: t('Tap Delivered on the shipment: receiver name, a photo or signature, then Save. If it failed, choose the reason.', 'ഷിപ്പ്മെന്റിൽ Delivered അമർത്തുക: സ്വീകരിച്ചയാളുടെ പേര്, ഫോട്ടോ അല്ലെങ്കിൽ ഒപ്പ്, പിന്നെ Save. നടന്നില്ലെങ്കിൽ കാരണം തിരഞ്ഞെടുക്കുക.', 'शिपमेंट पर Delivered दबाएँ: लेने वाले का नाम, फ़ोटो या साइन, फिर Save। न हो पाए तो कारण चुनें।', 'اضغط Delivered على الشحنة: اسم المستلم وصورة أو توقيع ثم Save. إذا لم يتم التسليم اختر السبب.') }
    ] },
    { id: 'cash', icon: '🔒', who: 'manager', title: t("Close today's cash", 'ഇന്നത്തെ ക്യാഷ് ക്ലോസ് ചെയ്യാം', 'आज का कैश बंद करें', 'إغلاق نقدية اليوم'), steps: [
        { page: 'accounts.html', search: '?tab=cash', target: '[data-close]', text: t('Each currency shows what should be in the drawer: opening + received − paid out.', 'ഓരോ കറൻസിയിലും ഡ്രോയറിൽ എത്ര ഉണ്ടാകണമെന്ന് കാണിക്കും: തുടക്കം + കിട്ടിയത് − കൊടുത്തത്.', 'हर करेंसी में दिखता है कि दराज़ में कितना होना चाहिए: शुरुआत + मिला − दिया।', 'لكل عملة يظهر ما يجب أن يكون في الدرج: الافتتاح + المقبوض − المدفوع.') },
        { page: 'accounts.html', search: '?tab=cash', target: '[data-close] input[name="counted"]', text: t('Count the cash in the drawer and type the amount. Add a note if it is different.', 'ഡ്രോയറിലെ പണം എണ്ണി തുക ടൈപ്പ് ചെയ്യുക. വ്യത്യാസമുണ്ടെങ്കിൽ കുറിപ്പ് ചേർക്കുക.', 'दराज़ का कैश गिनकर रक़म लिखें। फ़र्क़ हो तो नोट लिखें।', 'عُدّ النقود في الدرج واكتب المبلغ. أضف ملاحظة إذا كان هناك فرق.') },
        { page: 'accounts.html', search: '?tab=cash', target: '[data-close] button', text: t('Tap Close. The day is saved with any difference.', 'Close അമർത്തുക. വ്യത്യാസം ഉൾപ്പെടെ ആ ദിവസം സേവ് ആകും.', 'Close दबाएँ। फ़र्क़ के साथ दिन सेव हो जाएगा।', 'اضغط Close. يُحفظ اليوم مع أي فرق.') }
    ] },
    { id: 'expense', icon: '🧾', who: 'office', title: t('Add an expense', 'ഒരു ചെലവ് ചേർക്കാം', 'ख़र्च जोड़ें', 'إضافة مصروف'), steps: [
        { page: 'accounts.html', search: '?tab=expenses', target: '[data-guide="add-add-expense"]', next: 'click', text: t('In Accounts → Our spending → Expenses, tap “Add expense”.', 'Accounts → Our spending → Expenses-ൽ “Add expense” അമർത്തുക.', 'Accounts → Our spending → Expenses में “Add expense” दबाएँ।', 'في Accounts ← Our spending ← Expenses اضغط “Add expense”.') },
        { page: 'accounts.html', search: '?tab=expenses', text: t('Fill in the amount, what it was for, who was paid and how (cash, card, bank). Save — it goes into the books at once.', 'തുക, എന്തിനാണ്, ആർക്ക് കൊടുത്തു, എങ്ങനെ (ക്യാഷ്, കാർഡ്, ബാങ്ക്) എന്നിവ നൽകുക. സേവ് ചെയ്യുക — ഉടനെ കണക്കിൽ ചേരും.', 'रक़म, किस लिए, किसे दिया और कैसे (कैश, कार्ड, बैंक) भरें। सेव करें — तुरंत हिसाब में जुड़ जाएगा।', 'أدخل المبلغ والغرض ولمن دُفع وكيف (نقداً، بطاقة، تحويل). احفظ — يُسجَّل في الحسابات فوراً.') }
    ] },
    { id: 'load', icon: '✈️', title: t('Make a load (MAWB / bag)', 'ഒരു ലോഡ് ഉണ്ടാക്കാം (MAWB / ബാഗ്)', 'लोड बनाएँ (MAWB / बैग)', 'إنشاء حمولة (MAWB / كيس)'), steps: [
        { page: 'consolidation.html', search: '?tab=mawb', target: '#newCons', next: 'click', text: t('In Loads, tap “New MAWB / container / bag”.', 'Loads-ൽ “New MAWB / container / bag” അമർത്തുക.', 'Loads में “New MAWB / container / bag” दबाएँ।', 'في Loads اضغط “New MAWB / container / bag”.') },
        { page: 'consolidation.html', search: '?tab=mawb', target: '#cNo', text: t('Type the MAWB (or bag) number, the airline and the flight.', 'MAWB (അല്ലെങ്കിൽ ബാഗ്) നമ്പർ, എയർലൈൻ, ഫ്ലൈറ്റ് എന്നിവ ടൈപ്പ് ചെയ്യുക.', 'MAWB (या बैग) नंबर, एयरलाइन और फ़्लाइट लिखें।', 'اكتب رقم MAWB (أو الكيس) وشركة الطيران ورقم الرحلة.') },
        { page: 'consolidation.html', search: '?tab=mawb', target: '#cBoxStart', text: t('Optional: the first box number (e.g. 401). Boxes are numbered in loading order.', 'വേണമെങ്കിൽ: ആദ്യ പെട്ടി നമ്പർ (ഉദാ. 401). ലോഡ് ചെയ്യുന്ന ക്രമത്തിൽ നമ്പർ വരും.', 'चाहें तो: पहला डिब्बा नंबर (जैसे 401)। लोड होने के क्रम में नंबर लगेंगे।', 'اختياري: رقم أول صندوق (مثلاً 401). تُرقّم الصناديق حسب ترتيب التحميل.') },
        { page: 'consolidation.html', search: '?tab=mawb', text: t('Save, open the load and scan each box into it. Then Export the manifest or Print.', 'സേവ് ചെയ്ത് ലോഡ് തുറന്ന് ഓരോ പെട്ടിയും സ്കാൻ ചെയ്ത് ചേർക്കുക. പിന്നെ മാനിഫെസ്റ്റ് Export അല്ലെങ്കിൽ Print ചെയ്യുക.', 'सेव करें, लोड खोलें और हर डिब्बा स्कैन करके जोड़ें। फिर मैनिफ़ेस्ट Export या Print करें।', 'احفظ، افتح الحمولة وامسح كل صندوق لإضافته. ثم صدّر البيان (Export) أو اطبعه.') }
    ] },
    { id: 'plan', icon: '⚖️', who: 'admin', title: t('Plan a load by weight', 'ഭാരം അനുസരിച്ച് ലോഡ് പ്ലാൻ ചെയ്യാം', 'वज़न के हिसाब से लोड प्लान करें', 'تخطيط حمولة حسب الوزن'), steps: [
        { page: 'consolidation.html', search: '?tab=mawb', target: '#planLoad', next: 'click', text: t('In Loads, tap “Plan a load”.', 'Loads-ൽ “Plan a load” അമർത്തുക.', 'Loads में “Plan a load” दबाएँ।', 'في Loads اضغط “Plan a load”.') },
        { page: 'consolidation.html', search: '?tab=mawb', text: t('Type the maximum kg, pick the country and branches. The oldest shipments go first; an AWB is never split. Untick any you do not want, then “Create & load”.', 'പരമാവധി കിലോ, രാജ്യം, ബ്രാഞ്ചുകൾ നൽകുക. പഴയ ഷിപ്പ്മെന്റുകൾ ആദ്യം പോകും; ഒരു AWB ഒരിക്കലും വിഭജിക്കില്ല. വേണ്ടാത്തവ അൺടിക്ക് ചെയ്ത് “Create & load” അമർത്തുക.', 'अधिकतम किलो, देश और ब्रांच चुनें। पुराने शिपमेंट पहले जाएँगे; एक AWB कभी नहीं बँटेगा। जो न चाहिए उन्हें हटाएँ, फिर “Create & load”।', 'اكتب الحد الأقصى بالكيلو واختر الدولة والفروع. الشحنات الأقدم أولاً، ولا يُقسَّم AWB أبداً. ألغِ تحديد ما لا تريده ثم اضغط “Create & load”.') }
    ] },
    { id: 'checkin', icon: '⏰', title: t('Check in and out', 'ചെക്ക് ഇൻ / ഔട്ട് ചെയ്യാം', 'चेक इन और आउट करें', 'تسجيل الحضور والانصراف'), steps: [
        { page: 'attendance.html', target: '#punchBtn', text: t('Tap this button when you arrive and when you leave. Allow location if the phone asks.', 'എത്തുമ്പോഴും പോകുമ്പോഴും ഈ ബട്ടൺ അമർത്തുക. ഫോൺ ചോദിച്ചാൽ ലൊക്കേഷൻ അനുവദിക്കുക.', 'आते और जाते समय यह बटन दबाएँ। फ़ोन पूछे तो लोकेशन की अनुमति दें।', 'اضغط هذا الزر عند وصولك وعند مغادرتك. اسمح بالموقع إذا طلب الهاتف.') }
    ] },
    { id: 'leave', icon: '🌴', title: t('Ask for leave', 'ലീവ് അപേക്ഷിക്കാം', 'छुट्टी माँगें', 'طلب إجازة'), steps: [
        { page: 'attendance.html', target: '#askLeave', next: 'click', text: t('Tap “Request leave”.', '“Request leave” അമർത്തുക.', '“Request leave” दबाएँ।', 'اضغط “Request leave”.') },
        { page: 'attendance.html', target: '#lType', text: t('Choose the type of leave.', 'ലീവിന്റെ തരം തിരഞ്ഞെടുക്കുക.', 'छुट्टी का प्रकार चुनें।', 'اختر نوع الإجازة.') },
        { page: 'attendance.html', target: '#lFrom', text: t('Choose the first and last day, write the reason and send. Your manager is told.', 'ആദ്യ ദിവസവും അവസാന ദിവസവും തിരഞ്ഞെടുത്ത് കാരണം എഴുതി അയക്കുക. മാനേജറെ അറിയിക്കും.', 'पहला और आख़िरी दिन चुनें, कारण लिखें और भेजें। मैनेजर को सूचना जाएगी।', 'اختر أول وآخر يوم، اكتب السبب وأرسل. سيُبلَّغ مديرك.') }
    ] }
];

export const guideById = (id: string) => GUIDES.find(g => g.id === id);
/** may this person use the guide? */
export const guideFor = (g: Guide, role: string) =>
    !g.who || (g.who === 'admin' ? ['super_admin', 'head_office'].includes(role) : g.who === 'manager' ? ['super_admin', 'head_office', 'branch_manager'].includes(role) : role !== 'staff');
