// ضع هنا إعدادات مشروع Firebase بتاعك (من Project settings > Your apps > Web app)
// طول ما apiKey فاضي، التطبيق هيشتغل في "وضع التجربة" والبيانات هتتحفظ على الجهاز بس.
export const firebaseConfig = {
  apiKey: "AIzaSyAmRfpTo68i7st62CsN59vx-3k4pDr654o",
  authDomain: "money-care-7647a.firebaseapp.com",
  projectId: "money-care-7647a",
  storageBucket: "money-care-7647a.firebasestorage.app",
  messagingSenderId: "806837167902",
  appId: "1:806837167902:web:077a9a69532d7bbc7e0b0f"
};

// اسم المستخدم بتاع المدير (عبدالرحمن)، بحروف إنجليزي صغيرة
export const ADMIN_USER = "abdelrahman";

// كل اسم مستخدم بيتحول جوه Firebase لـ: الاسم@الدومين ده (مش إيميل حقيقي ومش بيتبعتله حاجة)
export const USER_DOMAIN = "money-care.app";
