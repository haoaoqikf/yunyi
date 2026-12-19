/** Style only a standalone amount. Keep original glyphs, sign, spacing and precision. */
const amount = /^([+−-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)([ \u00a0\u202f]*)(%|％|亿元|万元|元|美元|亿|万|人|次|件|单|吨|天|小时|分钟|秒|公里|千米|米|公斤|千克|克|GB|MB|TB|km|kg)$/u;

export function ContentMeasure({text}: {text: string}) {
  const parts = amount.exec(text);
  if (!parts || parts[0] !== text) return <>{text}</>;
  const [, value, gap, unit] = parts;
  return <span className="content-measure"><span>{value}</span>{gap}<span className="content-measure-unit">{unit}</span></span>;
}
