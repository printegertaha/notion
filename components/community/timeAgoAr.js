export function formatRelativeTimeAr(dateInput, lang = "ar") {
  if (!dateInput) return "";
  const ts = new Date(dateInput).getTime();
  if (Number.isNaN(ts)) return "";
  const isEn = lang === "en";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return isEn ? "Just now" : "الآن";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return isEn ? `${mins}m ago` : `منذ ${mins} د`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return isEn ? `${hours}h ago` : `منذ ${hours} س`;
  const days = Math.floor(hours / 24);
  if (days < 30) return isEn ? `${days}d ago` : `منذ ${days} ي`;
  const months = Math.floor(days / 30);
  if (months < 12) return isEn ? `${months}mo ago` : `منذ ${months} ش`;
  return new Date(ts).toLocaleDateString(isEn ? "en-US" : "ar-EG");
}

export function getPrivacyLabelAr(mode, lang = "ar") {
  const isEn = lang === "en";
  if (mode === "PUBLIC") return isEn ? "Public" : "عام";
  if (mode === "PRIVATE") return isEn ? "Private (Followers)" : "خاص بمتابعة";
  return isEn ? "Study Only" : "مذاكرة فقط";
}
