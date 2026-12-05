export function formatRelativeTimeAr(dateInput) {
  if (!dateInput) return "";
  const ts = new Date(dateInput).getTime();
  if (Number.isNaN(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "الآن";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `منذ ${mins} د`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `منذ ${hours} س`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `منذ ${days} ي`;
  const months = Math.floor(days / 30);
  if (months < 12) return `منذ ${months} ش`;
  return new Date(ts).toLocaleDateString("ar-EG");
}

export function getPrivacyLabelAr(mode) {
  if (mode === "PUBLIC") return "عام";
  if (mode === "PRIVATE") return "خاص بمتابعة";
  return "مذاكرة فقط";
}
