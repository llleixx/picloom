const units = ["B", "KB", "MB", "GB", "TB", "PB"];
const formats = new Map<string, Intl.NumberFormat>();

export function formatFileSize(bytes: number, locale: string) {
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024;
    index++;
  }
  const digits = index ? 1 : 0;
  const key = locale + digits;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formats.set(key, format);
  }
  return format.format(bytes) + " " + units[index];
}
