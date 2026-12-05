// ضع هنا إعدادات مشروع Firebase بتاعك (من Project settings > Your apps > Web app)
// طول ما apiKey فاضي، التطبيق هيشتغل في "وضع التجربة" والبيانات هتتحفظ على الجهاز بس.
export const firebaseConfig = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// اسم المستخدم بتاع المدير (عبدالرحمن)، بحروف إنجليزي صغيرة
export const ADMIN_USER = "";

// كل اسم مستخدم بيتحول جوه Firebase لـ: الاسم@الدومين ده (مش إيميل حقيقي ومش بيتبعتله حاجة)
export const USER_DOMAIN = "money-care.app";
