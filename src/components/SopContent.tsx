import React from 'react';
import { BookOpen, Download, Printer } from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { AppLanguage, LANGUAGE_LABELS } from '../data/translations';

interface SopSection {
  step: string;
  title: string;
  items: string[];
}

const SOP_DATA: Record<AppLanguage, { heading: string; subheading: string; sections: SopSection[] }> = {
  gu: {
    heading: 'મેડી લોકેટર (MEDI LOCATOR) — સંપૂર્ણ એપ SOP (માર્ગદર્શિકા)',
    subheading: 'ઓલ ઈન્ડિયા મેડિકલ સ્ટોર ડિરેક્ટરી • દરેક યુઝર માટે અલગ સુરક્ષિત વર્કસ્પેસ • ગુજરાતી, હિન્દી અને અંગ્રેજી સપોર્ટ',
    sections: [
      {
        step: '૦૧',
        title: 'લોગિન, રજીસ્ટ્રેશન અને ૭ દિવસની ફ્રી ટ્રાયલ',
        items: [
          'નવા યુઝર્સ "Register (૭ દિવસ ફ્રી ટ્રાયલ)" ટેબમાં નામ, બિઝનેસ નામ, મોબાઈલ, ઈમેલ અને પાસવર્ડ નાખીને અથવા સીધા "Continue with Google" વડે એકાઉન્ટ બનાવી શકે છે.',
          'ઈમેલ વેરિફિકેશન પૂર્ણ થતા જ તમારા નામનું અલગ પ્રાઈવેટ વર્કસ્પેસ (Workspace ID: ws_<uid>) ૭ દિવસની ફ્રી ટ્રાયલ સાથે તરત ચાલુ થઈ જશે.',
          '૭ દિવસ પૂરા થયા પછી સુપર એડમિન (Platform Owner) દ્વારા મંજૂરી મળ્યા બાદ એકાઉન્ટ કાયમી અથવા નક્કી કરેલી તારીખ સુધી ચાલુ રહે છે.',
        ],
      },
      {
        step: '૦૨',
        title: '૧૦૦% ડેટા સુરક્ષા અને પ્રાઈવેટ વર્કસ્પેસ (Tenant Isolation)',
        items: [
          'દરેક રજીસ્ટર્ડ યુઝરનો મેડિકલ ડેટાબેઝ, સ્ટાફ એકાઉન્ટ, વિઝિટ હિસ્ટ્રી, ફેવરિટ્સ અને બેકઅપ સંપૂર્ણપણે અલગ હોય છે.',
          'યુઝર A ક્યારેય યુઝર B ના મેડિકલ સ્ટોર કે કોન્ટેક્ટ જોઈ શકતો નથી. Firebase Firestore Rules સર્વર લેવલે ડેટા લોક રાખે છે.',
          'ડેટા ટ્રાન્સફર માત્ર Excel/CSV/JSON એક્સપોર્ટ-ઈમ્પોર્ટ અથવા સુપર એડમિન દ્વારા મંજૂર થયેલ Data Sharing Request થી જ થઈ શકે છે.',
        ],
      },
      {
        step: '૦૩',
        title: 'Android મોબાઈલ, iPhone અને Windows PC પર એપ ઇન્સ્ટોલ / ડાઉનલોડ',
        items: [
          'લોગિન ડેશબોર્ડ ઉપર આપેલા "Android / મોબાઈલ એપ ડાઉનલોડ કરો" બટન પર ક્લિક કરો.',
          'Android Chrome માં: બ્રાઉઝરના ઉપરના ૩ ટપકાં (⋮) → "Install app" અથવા "Add to Home screen" દબાવો. આનાથી તમારા ફોનમાં WebAPK એપ આઇકોન બની જશે.',
          'iPhone / iPad (Safari): Share બટન દબાવીને "Add to Home Screen" પસંદ કરો.',
          'Windows PC / Laptop: Chrome કે Edge બ્રાઉઝરના એડ્રેસ બારમાં "Install" આઇકોન દબાવીને ડેસ્કટોપ એપ તરીકે ચલાવો.',
        ],
      },
      {
        step: '૦૪',
        title: 'મેડિકલ સ્ટોર ઉમેરવાની ૪ સરળ રીતો',
        items: [
          '૧. મેન્યુઅલ એન્ટ્રી: "Add Medical" દબાવી સ્ટોરનું નામ, માલિકનું નામ, ફોન, વોટ્સએપ, સરનામું, રાજ્ય, જિલ્લો, તાલુકો, ગામ/શહેર, પિનકોડ અને મેપ પર પિન સેટ કરો.',
          '૨. Google Maps લિંક દ્વારા: કોઈ પણ Google Maps શેર લિંક (maps.app.goo.gl) પેસ્ટ કરો અને "Extract Location" દબાવતા જ અક્ષાંશ-રેખાંશ અને સરનામું આપમેળે ભરાઈ જશે.',
          '૩. લાઈવ મેપ અને નજીકના મેડિકલ સ્કેન: "Live India Map" અથવા "Nearby Medical" માં જઈને Google Places દ્વારા નજીકની ફાર્મસી શોધી એક ક્લિકથી સેવ કરો.',
          '૪. બલ્ક ઈમ્પોર્ટ: Backup & Restore માંથી CSV અથવા JSON ફાઈલ અપલોડ કરીને સેંકડો મેડિકલ સ્ટોર એકસાથે ઉમેરો (ડુપ્લિકેટ આપમેળે અટકી જશે).',
        ],
      },
      {
        step: '૦૫',
        title: 'રાજ્ય → જિલ્લો → તાલુકો → ગામ → પિનકોડ અને મેપ ડિરેક્ટરી',
        items: [
          '"રાજ્ય, તાલુકા અને પિનકોડ" વિભાગમાં ભારતના તમામ ૩૬ રાજ્યો અને કેન્દ્રશાસિત પ્રદેશોના સંપૂર્ણ જિલ્લા, ગુજરાતના તમામ ૩૩ જિલ્લા અને ૨૫૦+ તાલુકા તથા ગામની સંખ્યા જોઈ શકાય છે.',
          'કોઈ પણ રાજ્ય (દા.ત. ગુજરાત) પસંદ કરતા જ કુલ કેટલા જિલ્લા, તાલુકા, ગામ અને તમારા કેટલા મેડિકલ છે તે તરત દેખાશે.',
          'પિનકોડ મુજબ (Pincode Wise) ટેબમાં રાજ્ય પ્રમાણે ૬-અંકના પિનકોડ, તે પિનકોડમાં કેટલા મેડિકલ છે તે સંખ્યા, અને દરેક મેડિકલનું નામ, સરનામું, ફોન નંબર અને મેપ લોકેશન જોઈ શકાય છે.',
          'બાજુમાં આવેલા લાઈવ મેપમાં તે વિસ્તારના તમામ સેવ કરેલા મેડિકલ તેમજ "આ વિસ્તારના મેડિકલ મેપમાંથી શોધો" વડે Google Maps પરના મેડિકલનું અલગ લિસ્ટ પણ મળે છે.',
        ],
      },
      {
        step: '૦૬',
        title: 'લાઈવ ઈન્ડિયા મેપ અને મેપ અંદરના મેડિકલનું લિસ્ટ',
        items: [
          'રાજ્ય, જિલ્લો, તાલુકો અથવા પિનકોડ ફિલ્ટર પસંદ કરતા જ મેપ તે વિસ્તાર પર ઝૂમ થાય છે.',
          'મેપની બાજુમાં કે નીચે તે જ વિસ્તારમાં આવેલા તમામ મેડિકલ સ્ટોર્સનું લિસ્ટ દેખાય છે જ્યાંથી સીધો ફોન કોલ, WhatsApp, Google Maps નેવિગેશન અને પ્રોફાઇલ ખોલી શકાય છે.',
        ],
      },
      {
        step: '૦૭',
        title: 'ફિલ્ડ વિઝિટ અને ફોલો-અપ ટ્રેકિંગ (Visits & Follow-Ups)',
        items: [
          'મેડિકલ પ્રોફાઇલ અથવા "વિઝિટ અને ફોલો-અપ" ટેબમાંથી કોઈ પણ સ્ટોરની મુલાકાત, નોંધ અને આગામી ફોલો-અપ તારીખ દાખલ કરો.',
          'પેન્ડિંગ અને પૂર્ણ થયેલા ફોલો-અપનું અલગ લિસ્ટ તથા રિપોર્ટ્સ મેળવો.',
        ],
      },
      {
        step: '૦૮',
        title: 'સ્ટાફ એકાઉન્ટ અને પરમિશન મેનેજમેન્ટ',
        items: [
          'વર્કસ્પેસ એડમિન "Staff Management" માં જઈને પોતાના સેલ્સ કે ફિલ્ડ સ્ટાફને ઈમેલ ઈન્વાઈટ મોકલી શકે છે.',
          'દરેક સ્ટાફ માટે અલગ પરમિશન (Add, Edit, Delete, Log Visit, View Reports, Export Data) ચાલુ કે બંધ કરી શકાય છે.',
          'સ્ટાફ માત્ર પોતાના એડમિનનું જ વર્કસ્પેસ જોઈ શકે છે, બીજા કોઈ યુઝરનું નહીં.',
        ],
      },
      {
        step: '૦૯',
        title: '૨૪ કલાક ઓટો બેકઅપ, રિસાયકલ બિન અને રિકવરી',
        items: [
          'કોઈ પણ મેડિકલ ડિલીટ કરવાથી તે સીધો કાયમી ડિલીટ થતો નથી — પહેલા "Recycle Bin" માં જાય છે જ્યાંથી એડમિન તેને Restore કરી શકે છે.',
          'દર ૨૪ કલાકે વર્કસ્પેસનો ઓટોમેટિક ક્લાઉડ બેકઅપ (SHA-256 ચેકસમ સાથે) સેવ થાય છે. મેન્યુઅલ બેકઅપ, JSON/CSV એક્સપોર્ટ અને 1-ક્લિક રિસ્ટોર સુવિધા પણ ઉપલબ્ધ છે.',
        ],
      },
      {
        step: '૧૦',
        title: 'પ્લેટફોર્મ ઓનર / સુપર એડમિન કંટ્રોલ',
        items: [
          'સુપર એડમિન પાસકોડ વેરિફિકેશન બાદ બધા રજીસ્ટર્ડ વર્કસ્પેસ, ટ્રાયલ સ્ટેટસ, નવા એકાઉન્ટની મંજૂરી/રદ/સસ્પેન્ડ, ટ્રાયલ એક્સટેન્શન, મેન્ટેનન્સ મોડ અને ડેટા-શેરિંગ રિક્વેસ્ટ મેનેજ કરી શકે છે.',
        ],
      },
    ],
  },
  hi: {
    heading: 'मेडी लोकेटर (MEDI LOCATOR) — संपूर्ण ऐप SOP गाइड',
    subheading: 'ऑल इंडिया मेडिकल स्टोर डायरेक्टरी • हर यूज़र के लिए अलग सुरक्षित वर्कस्पेस • गुजराती, हिंदी और अंग्रेज़ी भाषा',
    sections: [
      {
        step: '01',
        title: 'लॉगिन, रजिस्ट्रेशन और 7 दिन का फ्री ट्रायल',
        items: [
          'नए यूज़र "Register (7 दिन फ्री ट्रायल)" या "Continue with Google" द्वारा अपना निजी वर्कस्पेस बना सकते हैं।',
          'ईमेल वेरिफिकेशन पूरा होते ही 7 दिन का फुल-एक्सेस ट्रायल शुरू हो जाता है। ट्रायल के बाद सुपर एडमिन की स्वीकृति से एक्सेस आगे बढ़ता है।',
        ],
      },
      {
        step: '02',
        title: '100% डेटा सुरक्षा और अलग वर्कस्पेस (Tenant Isolation)',
        items: [
          'प्रत्येक यूज़र का मेडिकल डेटा, स्टाफ, विज़िट हिस्ट्री और बैकअप पूरी तरह अलग रहता है। कोई दूसरा यूज़र आपका डेटा नहीं देख सकता।',
        ],
      },
      {
        step: '03',
        title: 'Android मोबाइल, iPhone और Windows PC ऐप इंस्टॉल',
        items: [
          'लॉगिन डैशबोर्ड पर "Android / मोबाइल ऐप डाउनलोड करें" बटन दबाएं। Android Chrome में Menu (⋮) → "Install app" से सीधे होम स्क्रीन पर WebAPK इंस्टॉल हो जाता है।',
        ],
      },
      {
        step: '04',
        title: 'मेडिकल स्टोर जोड़ने के 4 तरीके',
        items: [
          '1. मैन्युअल फॉर्म और मैप पिन, 2. Google Maps शेयर लिंक पेस्ट करके ऑटो-फिल, 3. Google Places लाइव स्कैन से सेव, 4. CSV/JSON बल्क इम्पोर्ट।',
        ],
      },
      {
        step: '05',
        title: 'राज्य → जिला → तालुका → गांव → पिनकोड और मैप लिस्ट',
        items: [
          'सभी 36 राज्यों/UTs के जिले, गुजरात के सभी 33 जिले व 250+ तालुका, गांवों की संख्या और पिनकोड-वार मेडिकल लिस्ट नाम, पते, फ़ोन और लोकेशन सहित देखें।',
        ],
      },
      {
        step: '06',
        title: 'विज़िट, स्टाफ परमिशन और 24 घंटे ऑटो बैकअप',
        items: [
          'फ़ॉलो-अप विज़िट लॉग करें, स्टाफ के लिए अलग-अलग अधिकार तय करें, रीसायकल बिन से डिलीट किए गए डेटा को वापस लाएं और 24 घंटे ऑटो क्लाउड बैकअप पाएं।',
        ],
      },
    ],
  },
  en: {
    heading: 'MEDI LOCATOR — Complete Application SOP',
    subheading: 'All India Medical Store Directory • Multi-Tenant Private Workspaces • English, Gujarati & Hindi Support',
    sections: [
      {
        step: '01',
        title: 'Login, Registration & 7-Day Free Trial',
        items: [
          'Register with Email/Password or sign in directly using Google. Every new verified user receives a private workspace with a full 7-day free trial.',
          'Once the trial expires, the workspace moves to Pending Approval until approved or extended by the Platform Owner.',
        ],
      },
      {
        step: '02',
        title: 'Strict Multi-Tenant Workspace Isolation',
        items: [
          'Each user owns an isolated workspace ID (ws_<uid>) with separate medical records, staff accounts, visits, favorites, backups, and settings enforced by Firestore Security Rules.',
        ],
      },
      {
        step: '03',
        title: 'Installing on Android, iPhone & Windows PC',
        items: [
          'Use the Install / Download App card on the Login Dashboard or header. On Android Chrome, tap Install App (WebAPK) to add Medi Locator directly to your home screen.',
        ],
      },
      {
        step: '04',
        title: '4 Ways to Add Medical Stores',
        items: [
          '1. Manual form with State, District, Taluka, Village, Pincode & Map pin. 2. Paste a Google Maps share link to auto-extract coordinates & address. 3. Live Google Places scan. 4. Bulk CSV/JSON import with duplicate protection.',
        ],
      },
      {
        step: '05',
        title: 'State → District → Taluka → Village → Pincode & Map Explorer',
        items: [
          'Browse all 36 States/UTs, full district lists (including all 33 Gujarat districts and 250+ talukas with village counts), pincode counts, and live inside-map medical lists with phone, address, and location.',
        ],
      },
      {
        step: '06',
        title: 'Visits, Staff RBAC, Recycle Bin & 24h Cloud Backups',
        items: [
          'Log field visits with follow-up reminders, create role-scoped staff accounts, soft-delete and restore via Recycle Bin, and rely on automated 24-hour SHA-256 verified backups.',
        ],
      },
    ],
  },
};

export const SopContent: React.FC = () => {
  const { lang, setLang } = useLanguage();
  const content = SOP_DATA[lang];

  const handleDownloadSopTxt = () => {
    const lines: string[] = [
      content.heading,
      content.subheading,
      '====================================================================',
      '',
    ];
    for (const sec of content.sections) {
      lines.push(`[${sec.step}] ${sec.title}`);
      for (const item of sec.items) {
        lines.push(`  • ${item}`);
      }
      lines.push('');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MEDI_LOCATOR_SOP_${lang.toUpperCase()}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50 text-teal-700 shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{content.heading}</h2>
            <p className="text-xs text-slate-500 mt-0.5">{content.subheading}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
            {(['gu', 'hi', 'en'] as AppLanguage[]).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                  lang === code ? 'bg-teal-600 text-white' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {LANGUAGE_LABELS[code]}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadSopTxt}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            SOP Download (.txt)
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / PDF
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {content.sections.map((sec) => (
          <div key={sec.step} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-teal-600 text-xs font-bold text-white shrink-0">
                {sec.step}
              </span>
              <h3 className="text-sm font-bold text-slate-900">{sec.title}</h3>
            </div>
            <ul className="space-y-2 text-xs text-slate-600 leading-relaxed">
              {sec.items.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-teal-600 font-bold mt-0.5">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
};
